import { startSandbox } from './debug/sandbox';

startSandbox().catch((error: unknown) => {
  console.error(error);
  document.body.textContent = 'Не удалось запустить игру. Обнови страницу или попробуй другой браузер.';
});
