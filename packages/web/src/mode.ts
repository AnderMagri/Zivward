/** True in the in-browser demo build (vite build --mode demo), where the API and the database run in the page itself.
    A constant, so the normal build leaves the demo code out. */
export const DEMO = import.meta.env.MODE === 'demo';
