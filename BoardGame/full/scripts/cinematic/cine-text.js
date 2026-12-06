// BoardGame/full/scripts/cinematic/cine-text.js
// Black/white glitch-flicker text overlay, vocal-onset-driven. Mirrors the
// existing module shape (cine-tiles.js, cine-camera.js): one file, one
// class, DOM-owning.

class CineText {
    constructor(hostEl) {
        this.el = document.createElement('div');
        this.el.id = 'cineText';
        // The band: a dark frosted strip behind the letters (view.html
        // #cineText .cine-band); :empty hides it when there is no text.
        this.band = document.createElement('span');
        this.band.className = 'cine-band';
        this.el.appendChild(this.band);
        hostEl.appendChild(this.el);
    }

    setText(str, color = '') {
        this.band.textContent = str;
        // A custom property, not `color`: the flicker keyframes in view.html
        // read var(--cine-color) for the lit steps, and an inline `color`
        // would be overridden by the animation.
        this.el.style.setProperty('--cine-color', color || '#fff');
    }

    // Restarts the glitch-flicker CSS animation (remove-reflow-readd, same
    // trick as triggerBeatPulse/triggerWash) on whatever text is currently
    // set. speedFactor (from CineTempo.computeTempo) shortens the flicker
    // under high tempo -- feels snappier when the music is busy. Defaults to
    // 1 so the method stays usable standalone.
    triggerFlicker(speedFactor = 1) {
        this.el.classList.remove('flicker');
        void this.el.offsetWidth; // force reflow so re-adding the class restarts the animation
        this.el.style.animationDuration = `${180 / speedFactor}ms`;
        this.el.classList.add('flicker');
    }

    remove() {
        this.el.remove();
    }
}

if (typeof window !== 'undefined') window.CineText = CineText;
if (typeof module !== 'undefined' && module.exports) module.exports = CineText;
