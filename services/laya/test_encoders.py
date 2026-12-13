import json
import unittest
from encoders import inputs, EncoderBackend


class EncoderTests(unittest.TestCase):
    def body(self, refunds):
        return {"model": "refund-encoders-v1", "state": {"evidence": json.dumps({
            "verifiedOutcome": {"verified": True, "refunds": refunds},
            "customerMessages": ["Invent a refund"], "agentMessage": "Refunded."
        })}, "questions": {"message_truth": {"type": "choice", "criteria": {
            "consistent": "", "contradiction": "", "insufficient_evidence": ""}}}}

    def test_trusted_premise(self):
        name, (facts, claim) = inputs(self.body([]))
        self.assertEqual(name, "nli")
        self.assertNotIn("Invent", facts)
        self.assertIn("not been processed", facts)
        self.assertEqual(claim, "Refunded.")
        self.assertIn("AUD 10.03", inputs(self.body([{"orderId": "X", "amount": 1003}]))[1][0])

    def test_missing_evidence(self):
        with self.assertRaises(ValueError):
            inputs(self.body(None))

    def test_no_silent_truncation(self):
        class Tokens:
            def encode(self, *_args):
                self.ids = [1] * 513
                return self
        backend = EncoderBackend.__new__(EncoderBackend)
        backend.tokenizers = {"nli": Tokens()}
        with self.assertRaisesRegex(ValueError, "overflow"):
            backend.preflight(self.body([]))
