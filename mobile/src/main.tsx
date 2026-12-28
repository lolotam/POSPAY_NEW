import { createRoot } from 'react-dom/client'
import App from './App'
import './app.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing PosPay app root')
createRoot(root).render(<App />)
