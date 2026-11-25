/* global AudioWorkletProcessor, registerProcessor */
// AudioWorklet for the capture window: hands each 128-sample block of the first input channel
// to the page. Served as a file (the CSP allows scripts from the app only, no blob: URLs).
class KiviroTap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("kiviro-tap", KiviroTap);
