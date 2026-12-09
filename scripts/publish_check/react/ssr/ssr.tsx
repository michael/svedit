import { renderToString } from 'react-dom/server';
import App from '../src/App.js';

console.log(renderToString(<App />));
