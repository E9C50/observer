import { mount } from 'svelte';
import './styles/theme.css';
import App from './App.svelte';
import { session } from './lib/state/session.svelte';
import { ui } from './lib/state/ui.svelte';

const app = mount(App, { target: document.getElementById('app')! });

if (import.meta.env.DEV) {
  (window as any).__app = { session, ui };
}

export default app;
