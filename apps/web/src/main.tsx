import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './style.css';
import './management.css';
import './behavior.css';
import './workspace.css';

createRoot(document.getElementById('root')!).render(<App />);
