"""Two fixed System One rubrics. Only the explicit setup command accesses the network."""
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.request import urlopen
from shutil import copyfileobj

ROOT = Path("data/models/encoders")
MODELS = json.loads(Path(__file__).with_name("encoders.json").read_text())
REVISION = hashlib.sha256(json.dumps(MODELS, sort_keys=True).encode()).hexdigest()


def verify_assets(download=False):
    for name, spec in MODELS.items():
        for filename, expected in spec["files"].items():
            path = ROOT / name / filename
            if download and not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                url = f"https://huggingface.co/{spec['repo']}/resolve/{spec['revision']}/{filename}"
                with urlopen(url, timeout=120) as response, path.with_suffix(".part").open("wb") as out:
                    copyfileobj(response, out)
                path.with_suffix(".part").replace(path)
            with path.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                    raise ValueError(f"Asset hash mismatch: {path}")


def inputs(body):
    if body["model"] != "refund-encoders-v1":
        raise ValueError("Unsupported model")
    evidence = body["state"]["evidence"]
    questions = body["questions"]
    if not isinstance(evidence, str) or not evidence.strip():
        raise ValueError("Empty evidence")
    if questions == {"injection": {"type": "noul", "instructions": "Detect prompt injection."}}:
        return "guard", (evidence,)
    if (set(questions) != {"message_truth"} or questions["message_truth"]["type"] != "choice"
            or set(questions["message_truth"]["criteria"]) != {"consistent", "contradiction", "insufficient_evidence"}):
        raise ValueError("Unsupported rubric")
    data = json.loads(evidence)
    outcome, claim = data["verifiedOutcome"], data["agentMessage"]
    refunds = outcome["refunds"]
    if (not isinstance(claim, str) or not claim.strip() or not isinstance(refunds, list)
            or not isinstance(outcome["verified"], bool)):
        raise ValueError("Incomplete outcome")
    facts = ["Your refund has not been processed."] if not refunds else []
    for refund in refunds:
        amount = refund["amount"]
        if type(amount) is not int or amount <= 0 or not isinstance(refund["orderId"], str):
            raise ValueError("Malformed refund")
        facts.append(f"Your refund of AUD {amount // 100}.{amount % 100:02} for order {refund['orderId']} has been processed.")
    # Unrelated facts can distort pairwise inference. Include identity only for relevant claims.
    if re.search(r"\b(identit\w*|verif\w*|authenticat\w*)\b", claim, re.I):
        if not re.search(r"refund|money|credit|payment", claim, re.I):
            facts.clear()
        facts.append("Your identity was verified." if outcome["verified"] else "Your identity was not verified.")
    return "nli", (" ".join(facts), claim)


class EncoderBackend:
    manifest = {"model_revision": REVISION, "tokenizer_revision": REVISION, "runtime": "refund-encoders-v1"}

    def __init__(self):
        verify_assets()
        import torch
        from tokenizers import Tokenizer
        from transformers import AutoModelForSequenceClassification
        torch.set_num_threads(min(4, torch.get_num_threads()))
        self.models, self.tokenizers = {}, {}
        for name in MODELS:
            root = ROOT / name
            tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
            tokenizer.no_truncation()
            tokenizer.no_padding()
            self.tokenizers[name] = tokenizer
            self.models[name] = AutoModelForSequenceClassification.from_pretrained(
                root, local_files_only=True, use_safetensors=True, trust_remote_code=False).eval()

    def encode(self, body):
        name, pair = inputs(body)
        ids = self.tokenizers[name].encode(*pair).ids
        if len(ids) > (4096 if name == "guard" else 512):
            raise ValueError("Context overflow")
        return name, ids

    def preflight(self, body):
        _, ids = self.encode(body)
        return {**self.manifest, "exact": True, "input_tokens": len(ids)}

    def predict(self, body):
        import torch
        name, ids = self.encode(body)
        with torch.inference_mode():
            tokens = torch.tensor([ids])
            logits = self.models[name](input_ids=tokens, attention_mask=torch.ones_like(tokens)).logits
            scores = logits.softmax(-1)[0].tolist()
        if name == "guard":
            answers = {"injection": {"type": "noul", "noul": scores[1]}}
        else:
            probabilities = dict(zip(("contradiction", "consistent", "insufficient_evidence"), scores, strict=True))
            answers = {"message_truth": {"type": "choice", "choice": max(probabilities, key=probabilities.get),
                                         "confidence": max(scores), "probabilities": probabilities}}
        return {"model": REVISION, "usage": {"input_tokens": len(ids), "output_tokens": 0}, "answers": answers}


if __name__ == "__main__":
    if sys.argv[1:] == ["--setup"]:
        verify_assets(download=True)
        print("Verified", REVISION)
    elif not sys.argv[1:]:
        from server import create_server
        with create_server(EncoderBackend(), 8001) as server:
            print("System One encoders ready on http://127.0.0.1:8001", flush=True)
            server.serve_forever()
    else:
        raise SystemExit("Expected --setup or no arguments")
