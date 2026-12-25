"""Server rules and physics for the Zone Strike arena."""

import math
import time

W, H, GOAL_WIDTH = 540, 960, 140
TURN_SECONDS, MATCH_SECONDS, MAX_TIMEOUTS = 60, 300, 3
GOAL_PAUSE_SECONDS = 1.25
ZONES = [(W / 2, H / 2, 72), (W * .2, H * .32, 62), (W * .8, H * .68, 62)]


def formation():
    balls = []
    for fx, dy in ((.14, 120), (.38, 205), (.62, 205), (.86, 120)):
        balls.extend((dict(t=0, x=W*fx, y=H-dy, vx=0, vy=0, r=24, m=2),
                      dict(t=1, x=W*fx, y=dy, vx=0, vy=0, r=24, m=2)))
    balls.append(dict(puck=True, t=-1, x=W/2, y=H/2+90, vx=0, vy=0, r=18, m=1))
    return balls


def zones(balls, active):
    owners = []
    for i, (x, y, radius) in enumerate(ZONES):
        sides = {b['t'] for b in balls if not b.get('puck') and math.hypot(b['x']-x, b['y']-y) < radius}
        owners.append(next(iter(sides)) if i in active and len(sides) == 1 else None)
    return owners


def new_state(players, option):
    now = time.time()
    balls = formation()
    return dict(kind='zone', players=players, balls=balls, score=[0, 0], turn=0,
                turn_player_id=players[0]['id'], status='playing', phase='aim',
                turn_deadline=now+TURN_SECONDS, match_deadline=now+MATCH_SECONDS,
                active_zones=[0, 1], zone_rotation=0, owners=zones(balls, [0, 1]),
                target=10 if option == 'First to 10 goals' else 5, timeouts=[0, 0], sequence=0, winner_id=None)


def rotate(state, now):
    rotation = int(max(0, MATCH_SECONDS - (state['match_deadline'] - now)) // 15) % 3
    active = [rotation, (rotation+1) % 3]
    return dict(state, zone_rotation=rotation, active_zones=active, owners=zones(state['balls'], active))


def step(balls):
    goal, events = -1, []
    h = 1 / 240
    for _ in range(4):
        for b in balls:
            b['x'] += b['vx']*h; b['y'] += b['vy']*h
            speed = math.hypot(b['vx'], b['vy'])
            friction = (1 - (.08 if speed < 80 else .02)) ** (h*60)
            b['vx'] *= friction; b['vy'] *= friction
            r = b['r']
            if b['x'] < r:
                b['x'] = r; b['vx'] = abs(b['vx'])*.85
            elif b['x'] > W-r:
                b['x'] = W-r; b['vx'] = -abs(b['vx'])*.85
            slot = b.get('puck') and abs(b['x']-W/2) < GOAL_WIDTH/2-r*.2
            if b['y'] < r and not slot:
                b['y'] = r; b['vy'] = abs(b['vy'])*.85
            if b['y'] > H-r and not slot:
                b['y'] = H-r; b['vy'] = -abs(b['vy'])*.85
            if b.get('puck'):
                if b['y'] < 0: goal = 0
                elif b['y'] > H: goal = 1
            dx, dy = b['x']-W/2, b['y']-H/2
            d, mr = math.hypot(dx, dy), 24+r
            if 0 < d < mr:
                nx, ny = dx/d, dy/d
                b['x'] = W/2+nx*mr; b['y'] = H/2+ny*mr
                vn = b['vx']*nx+b['vy']*ny
                if vn < 0:
                    b['vx'] -= 2*vn*nx; b['vy'] -= 2*vn*ny
                kick = 1000 if b.get('puck') else 450
                v2 = b['vx']*nx+b['vy']*ny
                if v2 < kick:
                    b['vx'] += (kick-v2)*nx; b['vy'] += (kick-v2)*ny
                events.append(['hit', 900])
        for i, a in enumerate(balls):
            for b in balls[i+1:]:
                dx, dy = b['x']-a['x'], b['y']-a['y']
                d, mr = math.hypot(dx, dy), a['r']+b['r']
                if not 0 < d < mr: continue
                nx, ny = dx/d, dy/d
                im = 1/a['m']+1/b['m']; overlap = mr-d
                a['x'] -= nx*overlap/a['m']/im; a['y'] -= ny*overlap/a['m']/im
                b['x'] += nx*overlap/b['m']/im; b['y'] += ny*overlap/b['m']/im
                v = (b['vx']-a['vx'])*nx+(b['vy']-a['vy'])*ny
                if v >= 0: continue
                impulse = -1.9*v/im
                a['vx'] -= impulse*nx/a['m']; a['vy'] -= impulse*ny/a['m']
                b['vx'] += impulse*nx/b['m']; b['vy'] += impulse*ny/b['m']
                if v < -120: events.append(['hit', -v])
        if goal >= 0: break
    return goal, events


def finish_if_needed(state, now):
    score = state['score']
    if max(score) >= state['target'] or (now >= state['match_deadline'] and score[0] != score[1]):
        side = 0 if score[0] > score[1] else 1
        return dict(state, status='done', winner_id=state['players'][side]['id'],
                    finish_reason='goals' if max(score) >= state['target'] else 'match_time',
                    turn_deadline=None)
    return state


def shot(state, player_id, index, angle, power):
    now = time.time()
    if state['status'] != 'playing' or state['turn_player_id'] != player_id or now >= state['turn_deadline']:
        raise ValueError('Your turn has ended.')
    if now < state.get('ready_at', 0):
        raise ValueError('Wait for the discs to stop.')
    if now >= state['match_deadline'] and state['score'][0] != state['score'][1]:
        raise ValueError('The match has ended.')
    side = state['turn']
    if type(index) is not int or not 0 <= index < 8 or state['balls'][index].get('t') != side:
        raise ValueError('Select one of your strikers.')
    if not all(type(v) in (int, float) and math.isfinite(v) for v in (angle, power)) or not 0.08 <= power <= 1:
        raise ValueError('Invalid shot.')
    state = rotate(state, now)
    balls = [dict(b) for b in state['balls']]
    boosted = state['owners'].count(side) >= 2
    speed = 2000*power*(1.25 if boosted else 1)
    if boosted:
        balls[index]['m'] = 5
    balls[index]['vx'] = math.cos(angle)*speed; balls[index]['vy'] = math.sin(angle)*speed
    # Include the starting positions and sample at 30 Hz. The client interpolates
    # between samples at its display refresh rate.
    frames = [[[round(b['x'], 2), round(b['y'], 2)] for b in balls]]
    frame_times, sounds, goal = [0], [], -1
    for tick in range(540):
        goal, events = step(balls)
        if events: sounds.append([tick, min(900, max(e[1] for e in events))])
        moving = any(math.hypot(b['vx'], b['vy']) > 8 for b in balls)
        if tick % 2 == 1 or goal >= 0 or not moving:
            frames.append([[round(b['x'], 2), round(b['y'], 2)] for b in balls])
            frame_times.append(tick+1)
        if goal >= 0 or not moving: break
    score = list(state['score'])
    if goal >= 0:
        score[goal] += 2 if state['owners'].count(goal) >= 1 else 1
        puck = balls[-1]; puck.update(x=W/2, y=H/2+(-90 if goal == 0 else 90), vx=0, vy=0)
    for b in balls:
        b.update(vx=0, vy=0)
        if not b.get('puck'):
            b['m'] = 2
    next_side = 1-side
    # Start playback after simulation so computation time does not consume the shot.
    started_at = time.time()
    ready_at = started_at + (tick+1)/60 + (GOAL_PAUSE_SECONDS if goal >= 0 else 0)
    result = dict(state, balls=balls, score=score, turn=next_side,
                  turn_player_id=state['players'][next_side]['id'], sequence=state['sequence']+1,
                  ready_at=ready_at, turn_deadline=ready_at+TURN_SECONDS,
                  animation=dict(index=index, frames=frames, frame_ticks=frame_times, sounds=sounds,
                                 ticks=tick+1, goal=goal, started_at=started_at))
    result['owners'] = zones(balls, result['active_zones'])
    return finish_if_needed(result, now)
