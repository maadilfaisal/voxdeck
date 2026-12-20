"use strict";

// Only session metadata lives here. Never retain frames, audio or field values.
class DesktopContext {
    constructor() { this.reset(); }
    reset() { this.windows = new Map(); this.apps = []; this.recent = []; this.revision = 0; }
    remember(point) {
        this.windows.delete(point.window);
        this.windows.set(point.window, {control:point.control, at:Date.now()});
        if (this.windows.size > 12) this.windows.delete(this.windows.keys().next().value);
        this.recent.push({window:point.window, control:point.control});
        if (this.recent.length > 8) this.recent.shift();
    }
    watch(bus, thumbnail, diff) {
        let previous;
        bus.onObservation = frame => {
            const next = thumbnail(frame.jpeg);
            if (!next) return;
            if (previous && (previous.width !== next.width || previous.height !== next.height ||
                diff(previous.data,next.data,next.width,next.height).fraction > 0.30)) this.revision++;
            previous = next;
        };
    }
}

function takeover(read, cancel) {
    let last = read(), expected;
    const check = () => {
        const p = read();
        if (p.x === last.x && p.y === last.y) return;
        last = p;
        if (expected && Date.now() <= expected.until && Math.hypot(p.x-expected.x,p.y-expected.y) < 4) {
            expected = null;
            return;
        }
        cancel();
    };
    const timer = setInterval(check, 16);
    timer.unref?.();
    return {stop:()=>clearInterval(timer), expect(x,y) { check(); expected={x,y,until:Date.now()+160}; }};
}
module.exports = {DesktopContext,takeover};
