// Bun 1.4's memoryPressure overload hides Node's inherited signal off signature.
declare namespace NodeJS {
  interface Process {
    off(event: Signals, listener: SignalsListener): this;
  }
}
