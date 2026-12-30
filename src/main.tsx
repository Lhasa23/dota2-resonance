import { createRoot } from 'react-dom/client';
import '@fontsource/rajdhani/latin-500.css';
import '@fontsource/rajdhani/latin-600.css';
import '@fontsource/rajdhani/latin-700.css';
import App from './App';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root was not found');

// Deliberately not wrapped in StrictMode: a capture MediaStream is owned by the
// session and stopping it in a dev double-invoked effect would end the stream.
createRoot(container).render(<App />);
