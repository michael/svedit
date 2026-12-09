import { render } from 'svelte/server';
import App from '../src/App.svelte';

console.log(render(App).body);
