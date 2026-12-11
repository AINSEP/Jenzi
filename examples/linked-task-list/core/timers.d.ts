// core/ type-checks without DOM or React Native types. Both faces' JavaScript hosts provide these two timers.
declare function setInterval(handler: () => void, ms: number): number;
declare function clearInterval(id: number | undefined): void;
