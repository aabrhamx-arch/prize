"""Authoritative Flick Pitch physics and turn rules."""
import math
import random
import time

W, H, GT, GB, DR, BR = 1200, 640, 190, 450, 32, 15
TURN_SECONDS = 60
MAX_TIMEOUTS = 3


def formation():
    layout = random.SystemRandom().choice([
        [(90, 320), (165, 225), (165, 415), (330, 320), (470, 200), (470, 440)],
        [(110, 320), (190, 255), (190, 385), (300, 190), (300, 450), (430, 320)],
        [(85, 300), (175, 215), (175, 425), (285, 320), (420, 170), (420, 470)],
    ])
    balls = [dict(x=W-x if s else x, y=y, vx=0, vy=0, r=DR, m=3, s=s)
             for s in range(2) for x, y in layout]
    balls.append(dict(x=W/2, y=H/2, vx=0, vy=0, r=BR, m=1, s=-1))
    return balls


def new_state(players, option):
    return dict(kind="flick", players=players, balls=formation(), score=[0, 0],
                turn=0, turn_player_id=players[0]["id"], status="playing",
                phase="aim", turn_deadline=time.time()+TURN_SECONDS,
                target=10 if option == "First to 10 kicks" else 5,
                winner_id=None, sequence=0, timeouts=[0, 0])


def step(balls):
    goal, moving = -1, False
    for o in balls:
        o["x"] += o["vx"]; o["y"] += o["vy"]
        o["vx"] *= .982; o["vy"] *= .982
        if math.hypot(o["vx"], o["vy"]) < .08:
            o["vx"] = o["vy"] = 0
        else:
            moving = True
        mouth = o["s"] < 0 and GT < o["y"] < GB
        if o["y"] < o["r"]:
            o["y"] = o["r"]; o["vy"] = abs(o["vy"])*.85
        if o["y"] > H-o["r"]:
            o["y"] = H-o["r"]; o["vy"] = -abs(o["vy"])*.85
        if not mouth:
            if o["x"] < o["r"]:
                o["x"] = o["r"]; o["vx"] = abs(o["vx"])*.85
            if o["x"] > W-o["r"]:
                o["x"] = W-o["r"]; o["vx"] = -abs(o["vx"])*.85
        elif o["x"] <= 0:
            goal = 1
        elif o["x"] >= W:
            goal = 0
    for i, p in enumerate(balls):
        for q in balls[i+1:]:
            dx, dy = q["x"]-p["x"], q["y"]-p["y"]
            d = math.hypot(dx, dy) or 1
            if d >= p["r"]+q["r"]:
                continue
            nx, ny = dx/d, dy/d
            push = (p["r"]+q["r"]-d)/(p["m"]+q["m"])
            p["x"] -= nx*push*q["m"]; p["y"] -= ny*push*q["m"]
            q["x"] += nx*push*p["m"]; q["y"] += ny*push*p["m"]
            v = (q["vx"]-p["vx"])*nx+(q["vy"]-p["vy"])*ny
            if v < 0:
                k = -1.9*v/(1/p["m"]+1/q["m"])
                p["vx"] -= k*nx/p["m"]; p["vy"] -= k*ny/p["m"]
                q["vx"] += k*nx/q["m"]; q["vy"] += k*ny/q["m"]
                moving = True
    return goal, moving


def shot(state, player_id, index, angle, power):
    if state["status"] != "playing" or state["turn_player_id"] != player_id:
        raise ValueError("It is not your turn.")
    if time.time() >= state["turn_deadline"]:
        raise ValueError("Turn time has expired.")
    side = state["turn"]
    balls = [dict(b) for b in state["balls"]]
    goal, frames = -1, 0
    if index != -1:
        if type(index) is not int or not side*6 <= index < side*6+6:
            raise ValueError("Select one of your own players.")
        if not all(type(v) in (int, float) and math.isfinite(v) for v in (angle, power)) or not 0.08 <= power <= 1:
            raise ValueError("Invalid shot.")
        balls[index]["vx"] = math.cos(angle)*power*24
        balls[index]["vy"] = math.sin(angle)*power*24
        for frames in range(1, 601):
            goal, moving = step(balls)
            if goal >= 0 or not moving:
                break
    score = list(state["score"])
    if goal >= 0:
        score[goal] += 1
    done = max(score) >= state["target"] or state["sequence"] >= 59
    turn = 1-goal if goal >= 0 else 1-side
    result = dict(state, balls=formation() if goal >= 0 else balls, score=score,
                  turn=turn, turn_player_id=state["players"][turn]["id"],
                  sequence=state["sequence"]+1, status="done" if done else "playing",
                  winner_id=state["players"][score.index(max(score))]["id"] if done and score[0] != score[1] else None,
                  turn_deadline=None if done else time.time()+TURN_SECONDS,
                  animation=dict(index=index, angle=angle, power=power, frames=frames, goal=goal))
    return result
