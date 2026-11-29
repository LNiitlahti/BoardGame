// BoardGame/full/scripts/cinematic/cine-materials.js
// Resolves a material ("lava"/"water"/"magic"/"dust") for any hex
// coordinate, loaded from shared/data/hex-materials.json. Lives under
// shared/ rather than full/data/ (unlike cinematic-scene.json) because
// materials are tied to the fixed terrain art and are meant to eventually
// be read by the live board renderer too, not just the cinematic.
//
// Each board version has its own art, so the file holds one map per board,
// keyed by layout name: { default, boards: { legacy: {...}, v2: {...} } }.
// Edit them with dev/hex-materials-editor.html.

class CineMaterials {
    constructor(doc) {
        this.default = (doc && doc.default) || 'dust';
        this.boards = (doc && doc.boards) || {};
        this.boardName = 'legacy';
    }

    // Which board's map to read; pass the board's layout (board-layouts.js).
    // Without one: Legacy.
    setLayout(layout) {
        this.boardName = (layout && layout.name) || 'legacy';
    }

    get materials() {
        return this.boards[this.boardName] || {};
    }

    materialFor(coord) {
        return this.materials[coord] || this.default;
    }

    // Never throws: a failed/missing fetch degrades to an all-default
    // CineMaterials instance rather than blocking the cinematic.
    static async load(url) {
        try {
            const res = await fetch(url);
            const doc = await res.json();
            return new CineMaterials(doc);
        } catch (e) {
            console.error('[CineMaterials] Failed to load, falling back to all-default:', e);
            return new CineMaterials(null);
        }
    }
}

if (typeof window !== 'undefined') window.CineMaterials = CineMaterials;
if (typeof module !== 'undefined' && module.exports) module.exports = CineMaterials;
