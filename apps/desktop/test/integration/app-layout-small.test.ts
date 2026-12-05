// The dock at the smaller window size, and Dockview's own motion. The tests: app-layout-suite.ts.
import { defineDockviewMotionTests, defineLayoutTests } from "./app-layout-suite.js";

defineLayoutTests([[1280, 800]]);
defineDockviewMotionTests();
