import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import './components/dung_chung/workspace_tokens.css';
import './components/admin/admin_access.css';
import './components/phieu_kham/patient_workspace.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
