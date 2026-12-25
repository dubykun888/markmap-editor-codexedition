import { createRoot } from 'react-dom/client';
import { defaultLanguage, readLaunchUrl } from './browser';
import { connectApp, isApp, observeImages, syncTheme } from './bridge';
import { MarkmapPage } from './components/MarkmapPage';
import { createTranslator } from './locale';
import styles from './styles.css';

syncTheme();
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncTheme);
const style = document.createElement('style');
style.textContent = styles;
document.head.append(style);
const root = createRoot(document.getElementById('root')!);
const language = defaultLanguage(navigator.language);

async function start() {
  const t = createTranslator(language);
  document.documentElement.lang = language;
  if (isApp) {
    root.render(<div className="mm-studio mm-start" role="status">{t('welcome.bootLoading')}</div>);
  }
  try {
    const { file, mode, lang = language } = isApp
      ? await connectApp()
      : readLaunchUrl(new URL(window.location.href));
    if (isApp) observeImages();
    document.documentElement.lang = lang;
    root.render(<MarkmapPage t={createTranslator(lang)} initialFile={file} initialMode={mode} />);
  } catch {
    root.render(
      <div className="mm-studio mm-start" role="alert">
        {t('welcome.bootError')}
        <button className="mm-btn mm-btn-primary" onClick={start}>{t('welcome.retry')}</button>
      </div>
    );
  }
}

void start();
