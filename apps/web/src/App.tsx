import { useEffect } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { db } from './db/dexie.ts';
import { ensurePersistenceRequested } from './db/persist.ts';
import { DbProvider } from './components/DbContext.tsx';
import { ToastProvider } from './components/Toast.tsx';
import { AppearanceProvider } from './features/appearance/AppearanceContext.tsx';
import { LanguageProvider } from './features/language/LanguageContext.tsx';
import { ThemeProvider } from './features/theme/ThemeContext.tsx';
import { WeatherProvider } from './features/weather/WeatherContext.tsx';
import { useAutoBackup } from './features/importExport/useAutoBackup.ts';
import { AppRoutes } from './routes.tsx';

/** The address the app is served under: "/" normally, "/studyfox/" on GitHub Pages. */
const routerBasename = () => import.meta.env.BASE_URL.replace(/\/+$/, '') || undefined;

export function App() {
  useEffect(() => {
    void ensurePersistenceRequested(db).catch(() => undefined);
  }, []);
  useAutoBackup(db);

  return (
    <ThemeProvider>
      <AppearanceProvider>
        <WeatherProvider>
          <DbProvider db={db}>
            <ToastProvider>
              <LanguageProvider>
                <BrowserRouter basename={routerBasename()}>
                  <AppRoutes />
                </BrowserRouter>
              </LanguageProvider>
            </ToastProvider>
          </DbProvider>
        </WeatherProvider>
      </AppearanceProvider>
    </ThemeProvider>
  );
}
