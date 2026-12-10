import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './classic-ludo.css';

const COLORS = ['red', 'green', 'yellow', 'blue'];
const COLOR = { red: '#e4202b', green: '#10a649', yellow: '#fde21c', blue: '#1b93e8' };
const START = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const TRACK = (() => {
  const cells = [];
  const add = (row, col, rowStep, colStep, count) => {
    for (let i = 0; i < count; i += 1) cells.push([row + rowStep * i, col + colStep * i]);
  };
  add(6, 1, 0, 1, 5); add(5, 6, -1, 0, 6); add(0, 7, 0, 1, 2); add(1, 8, 1, 0, 5);
  add(6, 9, 0, 1, 6); add(7, 14, 1, 0, 2); add(8, 13, 0, -1, 5); add(9, 8, 1, 0, 6);
  add(14, 7, 0, -1, 2); add(13, 6, -1, 0, 5); add(8, 5, 0, -1, 6); add(7, 0, -1, 0, 2);
  return cells;
})();
const HOME = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [8, 7]],
};
const YARD = {
  red: [[1.15, 1.5], [1.15, 3.5], [3.15, 1.5], [3.15, 3.5]],
  green: [[1.15, 10.5], [1.15, 12.5], [3.15, 10.5], [3.15, 12.5]],
  yellow: [[10.15, 10.5], [10.15, 12.5], [12.15, 10.5], [12.15, 12.5]],
  blue: [[10.15, 1.5], [10.15, 3.5], [12.15, 1.5], [12.15, 3.5]],
};
const YARD_ORIGIN = { red: [0, 0], green: [0, 60], yellow: [60, 60], blue: [60, 0] };
const CENTER_POS = { red: [7, 6], green: [6, 7], yellow: [7, 8], blue: [8, 7] };
const ARROWS = { '0,7': ['↓', 'green'], '7,0': ['→', 'red'], '7,14': ['←', 'yellow'], '14,7': ['↑', 'blue'] };
export const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const DIE_ROTATION = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] };
const U = 100 / 15;
const keyFor = ([row, col]) => `${row},${col}`;

export const CLASSIC_BOARD_PREVIEW = {
  players: COLORS.map((color, index) => ({ color, name: `Player ${index + 1}`, userId: -index - 1, tokens: [-1, -1, -1, -1] })),
  currentPlayerIndex: 0,
  validMoves: [],
};

function tokenCoord(color, progress, tokenIndex) {
  if (progress < 0) return YARD[color][tokenIndex];
  if (progress < 52) return TRACK[(START[color] + progress) % 52];
  if (progress < 58) return HOME[color][progress - 52];
  return CENTER_POS[color];
}

export function ClassicLudoBoard({ match, userId, onMove, turnSecondsLeft, rolling = false }) {
  const [animatedProgress, setAnimatedProgress] = useState({});
  const previousMatch = useRef(null);
  const moveTimers = useRef(new Map());
  const players = match?.players || [];
  const current = players[match?.currentPlayerIndex];
  const canMove = !rolling && current?.userId === userId && (turnSecondsLeft === undefined || turnSecondsLeft > 0);

  useLayoutEffect(() => {
    const previous = previousMatch.current;
    previousMatch.current = match;
    const clearTimers = () => {
      for (const clear of moveTimers.current.values()) clear();
      moveTimers.current.clear();
    };
    if (!previous || previous.matchId !== match.matchId) {
      clearTimers();
      setAnimatedProgress({});
      return;
    }

    for (const player of players) {
      if (player.forfeited) continue;
      const priorPlayer = previous.players?.find((entry) => entry.userId === player.userId);
      if (!priorPlayer) continue;
      for (let token = 0; token < (player.tokens || []).length; token += 1) {
        const from = Number(priorPlayer.tokens?.[token] ?? -1);
        const to = Number(player.tokens[token]);
        if (from === to) continue;
        const key = `${player.userId}-${token}`;
        moveTimers.current.get(key)?.();
        moveTimers.current.get(`${key}:settle`)?.();
        moveTimers.current.delete(`${key}:settle`);
        setAnimatedProgress((currentProgress) => ({ ...currentProgress, [key]: from }));
        if (from >= 0 && to > from && to <= 58) {
          let step = from;
          const timer = window.setInterval(() => {
            step += 1;
            setAnimatedProgress((currentProgress) => ({ ...currentProgress, [key]: step }));
            if (step >= to) {
              window.clearInterval(timer);
              moveTimers.current.delete(key);
              const settle = window.setTimeout(() => {
                setAnimatedProgress((currentProgress) => { const next = { ...currentProgress }; delete next[key]; return next; });
                moveTimers.current.delete(`${key}:settle`);
              }, 120);
              moveTimers.current.set(`${key}:settle`, () => window.clearTimeout(settle));
            }
          }, 150);
          moveTimers.current.set(key, () => window.clearInterval(timer));
        } else {
          const frame = window.requestAnimationFrame(() => {
            setAnimatedProgress((currentProgress) => ({ ...currentProgress, [key]: to }));
            const settle = window.setTimeout(() => {
              setAnimatedProgress((currentProgress) => { const next = { ...currentProgress }; delete next[key]; return next; });
              moveTimers.current.delete(key);
              moveTimers.current.delete(`${key}:settle`);
            }, from < 0 && to >= 0 ? 260 : 500);
            moveTimers.current.set(`${key}:settle`, () => window.clearTimeout(settle));
          });
          moveTimers.current.set(key, () => window.cancelAnimationFrame(frame));
        }
      }
    }
  }, [match, players]);

  useEffect(() => () => {
    for (const clear of moveTimers.current.values()) clear();
    moveTimers.current.clear();
  }, []);

  const progressFor = (player, token) => animatedProgress[`${player.userId}-${token}`] ?? player.tokens[token];
  const pieces = useMemo(() => {
    const groups = new Map();
    for (const player of players) {
      if (player.forfeited) continue;
      for (let token = 0; token < 4; token += 1) {
        const progress = Number(animatedProgress[`${player.userId}-${token}`] ?? player.tokens?.[token] ?? -1);
        const cell = tokenCoord(player.color, progress, token);
        const key = keyFor(cell);
        const group = groups.get(key) || [];
        group.push({ player, token, progress, cell });
        groups.set(key, group);
      }
    }
    return groups;
  }, [players, animatedProgress]);
  const tokens = players.flatMap((player) => player.forfeited ? [] : (player.tokens || []).map((position, token) => {
    const progress = Number(progressFor(player, token) ?? position ?? -1);
    const cell = tokenCoord(player.color, progress, token);
    const stack = pieces.get(keyFor(cell)) || [];
    const stackIndex = Math.max(0, stack.findIndex((piece) => piece.player.userId === player.userId && piece.token === token));
    const selectable = canMove && player.userId === userId && match.validMoves?.includes(token);
    const [row, col] = cell;
    const offset = stackIndex * 1.1;
    const style = { left: `calc(${col * U}% + ${offset}%)`, top: `calc(${row * U}% + ${offset}%)` };
    const label = `${player.name} ${player.color} token ${token + 1}${selectable ? ', tap to move' : ''}`;
    return <button key={`${player.userId}-${token}`} type="button" className={`classic-pawn ${selectable ? 'can' : ''}`} style={style} disabled={!selectable} onClick={() => onMove(token)} aria-label={label} title={label}>
      <span className="classic-pin" style={{ '--pawn-color': COLOR[player.color] }} />
    </button>;
  }));

  return <div className="classic-board-wrap">
    <div className="classic-board" role="group" aria-label="Classic four-color Ludo board">
      {COLORS.map((color) => {
        const [top, left] = YARD_ORIGIN[color];
        const player = players.find((seat) => seat.color === color);
        const labelTop = top + (top === 0 ? 0.8 : 34.4);
        return <React.Fragment key={color}>
          <div className={`classic-yard ${color}`} style={{ left: `${left}%`, top: `${top}%`, '--yard-color': COLOR[color] }}><i /></div>
          {YARD[color].map(([row, col], index) => <span className="classic-yard-spot" key={`${color}-${index}`} style={{ left: `${col * U + U / 2 - 4}%`, top: `${row * U + U * 0.85 - 4}%`, '--yard-color': COLOR[color] }} />)}
          {player && <div className={`classic-player-label ${player.forfeited ? 'forfeited' : ''}`} style={{ left: `${left}%`, top: `${labelTop}%` }}>{player.forfeited ? 'Forfeited' : player.userId === userId ? 'You' : player.name}</div>}
        </React.Fragment>;
      })}

      {TRACK.map(([row, col], index) => {
        const owner = COLORS.find((color) => START[color] === index);
        const arrow = ARROWS[`${row},${col}`];
        return <div key={`track-${index}`} className={`classic-cell ${owner ? `owner ${owner}` : ''}`} style={{ left: `${col * U}%`, top: `${row * U}%`, ...(owner ? { '--cell-color': COLOR[owner] } : {}) }}>
          {arrow ? <span className={`classic-arrow ${arrow[1]}`}>{arrow[0]}</span> : SAFE.has(index) && !owner ? <span className="classic-star">☆</span> : null}
        </div>;
      })}

      {Object.entries(HOME).flatMap(([color, path]) => path.map(([row, col], index) => <div key={`home-${color}-${index}`} className={`classic-cell classic-home ${color}`} style={{ left: `${col * U}%`, top: `${row * U}%`, '--cell-color': COLOR[color] }} />))}
      <div className="classic-center"><i>AB</i></div>
      <div className="classic-token-layer">{tokens}</div>
    </div>
  </div>;
}

export function ClassicLudoDie({ value, rolling, enabled, onClick, autoPlayed = false }) {
  const [rotation, setRotation] = useState(DIE_ROTATION[Number(value) || 1]);
  useEffect(() => {
    const face = DIE_ROTATION[Number(value) || 1];
    if (rolling) {
      setRotation([
        (Math.floor(Math.random() * 2) + 2) * 360 + face[0],
        (Math.floor(Math.random() * 2) + 2) * 360 + face[1],
      ]);
    } else {
      setRotation(face);
    }
  }, [value, rolling]);

  return <button type="button" className={`classic-roll ${enabled ? 'ready' : ''} ${rolling ? 'is-rolling' : ''} ${autoPlayed ? 'auto-played' : ''}`} onClick={onClick} disabled={!enabled} aria-label={enabled ? 'Roll the die' : 'Die unavailable'}>
    <i />
    <span className="classic-die-scene"><span className="classic-die-cube" style={{ transform: `rotateX(${rotation[0]}deg) rotateY(${rotation[1]}deg)`, transition: 'transform .95s cubic-bezier(.2,.7,.2,1)' }}>
      {[1, 2, 3, 4, 5, 6].map((number) => <span key={number} className={`classic-die-face face-${number}`}>
        {Array.from({ length: 9 }, (_, dot) => <b key={dot} className={PIPS[number].includes(dot) ? 'pip' : ''} />)}
      </span>)}
    </span></span>
  </button>;
}
