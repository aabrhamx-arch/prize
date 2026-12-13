import React, { useEffect, useState } from 'react';
import './player-avatar.css';

const initials = (name = '') => String(name).trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || '?';

export default function PlayerAvatar({ name, photoUrl, className = '', style }) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [photoUrl]);

  return <span className={`player-avatar ${className}`} style={style} aria-label={`${name || 'Player'} profile picture`}>
    <span className="player-avatar-fallback" aria-hidden="true">{initials(name)}</span>
    {photoUrl && !imageFailed && <img src={photoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} />}
  </span>;
}
