import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { watchForErrors } from './api/report';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/shell.css';
import './styles/pages.css';
import './styles/site.css';
import './styles/studio.css';
import './styles/post.css';
import './styles/admin.css';

watchForErrors();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
