import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './style.css';
import './workspace.css';
import './management.css';
import './behavior.css';

createRoot(document.getElementById('root')!).render(<App />);
