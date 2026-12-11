import { ArrowLeft, Gamepad2 } from 'lucide-react';

export default function LudoEmbed({ onBack }) {
  return <section className="ludo-embed-page">
    <div className="ludo-embed-heading">
      <div><span className="eyebrow">AB PRIZE · CLASSIC BOARD GAME</span><h2><Gamepad2 size={20} /> Ludo</h2><p>The supplied game runs with its original rules and controls.</p></div>
      <button className="button button-soft" onClick={onBack}><ArrowLeft size={15} /> Back to Arcade</button>
    </div>
    <iframe className="ludo-embed-frame" src="/ludo-classic.html" title="Ludo game" sandbox="allow-scripts allow-modals" allow="autoplay" />
  </section>;
}
