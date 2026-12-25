import { useCallback, useEffect, useState } from 'react';
import Battle from './pages/Battle.tsx';
import StyleSettingsPage from './pages/StyleSettings.tsx';
import { exportAll, importAll, loadCustomEnemy, loadSettings, saveCustomEnemy, saveSettings } from './settings.ts';
import type { SettingsMap } from './settings.ts';

type Page = 'battle' | 'styles';

export default function App() {
  const [page, setPage] = useState<Page>('battle');
  const [settings, setSettings] = useState<SettingsMap>(() => loadSettings());
  const [partyStyleIds, setPartyStyleIds] = useState<string[]>([]);

  useEffect(() => { saveSettings(settings); }, [settings]);
  const onPartyChange = useCallback((ids: string[]) => {
    setPartyStyleIds((prev) => (prev.length === ids.length && prev.every((x, i) => x === ids[i]) ? prev : ids));
  }, []);

  // ファイルに無いスタイルの設定は残し、同じスタイルはファイルの値にする
  const onImport = (text: string): string => {
    const { settings: s, enemy } = importAll(text);
    const same = Object.keys(s).filter((id) => id in settings).length;
    if (same && !window.confirm(`${same}件のスタイルは設定済みです。ファイルの値で上書きしますか`)) return '読み込みを中止しました';
    setSettings({ ...settings, ...s });
    if (enemy) saveCustomEnemy(enemy); // 仮想敵は次に読み込むときに反映される
    return `${Object.keys(s).length}件のスタイル設定を読み込みました`;
  };

  return (
    <div className="app">
      <header className="top">
        <h1>ヘブバン バトルシミュレータ</h1>
        <nav className="pages" aria-label="ページ">
          <button className={page === 'battle' ? 'on' : ''} aria-current={page === 'battle' ? 'page' : undefined} onClick={() => setPage('battle')}>バトル</button>
          <button className={page === 'styles' ? 'on' : ''} aria-current={page === 'styles' ? 'page' : undefined} onClick={() => setPage('styles')}>スタイル設定</button>
        </nav>
      </header>
      {/* どちらも表示したままにして、ページを切り替えても戦闘の状態が消えないようにする */}
      <div hidden={page !== 'battle'}>
        <Battle settings={settings} onPartyChange={onPartyChange} />
      </div>
      <div hidden={page !== 'styles'}>
        <StyleSettingsPage
          settings={settings}
          onChange={setSettings}
          partyStyleIds={partyStyleIds}
          exportText={() => exportAll(settings, loadCustomEnemy())}
          onImport={onImport}
        />
      </div>
    </div>
  );
}
