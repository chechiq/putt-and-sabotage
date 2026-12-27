import '@fontsource/russo-one/400.css';
import './fonts.css';
import { GameApp } from './client/GameApp';

async function boot() {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('sandbox')) {
    return (await import('./debug/sandbox')).startSandbox();
  }
  const game = await GameApp.start(document.getElementById('app')!);
  if (import.meta.env.DEV) Object.assign(window, { game });
}

boot().catch((error: unknown) => {
  console.error(error);
  document.body.textContent = 'Не удалось запустить игру. Проверь поддержку WebGL 2 и обнови страницу.';
});
