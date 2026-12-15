import { Link } from "react-router-dom";
import { Icon } from "../components/Icon";

export interface TileDef { icon: string; title: string; text: string; to?: string; onClick?: () => void }

export function SettingsTiles({ tiles, label }: { tiles: TileDef[]; label: string }) {
  return (
    <div className="pj-tiles" role="list" aria-label={label}>
      {tiles.map((t) => {
        const inner = (<><Icon name={t.icon} size={26} /><strong>{t.title}</strong><span>{t.text}</span></>);
        return t.to
          ? <Link key={t.title} role="listitem" className="pj-tile" to={t.to}>{inner}</Link>
          : <button key={t.title} role="listitem" type="button" className="pj-tile" onClick={t.onClick}>{inner}</button>;
      })}
    </div>
  );
}
