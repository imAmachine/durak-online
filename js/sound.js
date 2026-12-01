const SOUND_KEY = 'durak.sound-enabled';
const MASTER_VOLUME = .11;

let audioContext = null;
let masterGain = null;
let unlocked = false;

export function soundEnabled() {
  try {
    return localStorage.getItem(SOUND_KEY) !== '0';
  } catch (error) {
    return true;
  }
}

function setStoredEnabled(enabled) {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? '1' : '0');
  } catch (error) {}
}

export function audioState() {
  return soundEnabled();
}

export function unlockAudio() {
  if (typeof AudioContext === 'undefined' && typeof webkitAudioContext === 'undefined') return Promise.resolve(false);
  try {
    if (!audioContext) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return Promise.resolve(false);
      audioContext = new Context();
      masterGain = audioContext.createGain();
      masterGain.gain.value = soundEnabled() ? MASTER_VOLUME : 0;
      masterGain.connect(audioContext.destination);
    }
    unlocked = true;
    return audioContext.state === 'suspended' ? audioContext.resume().then(() => true).catch(() => false) : Promise.resolve(true);
  } catch (error) {
    return Promise.resolve(false);
  }
}

export function setSoundEnabled(enabled) {
  setStoredEnabled(enabled);
  if (masterGain) masterGain.gain.setTargetAtTime(enabled ? MASTER_VOLUME : 0, audioContext.currentTime, .02);
  return enabled;
}

function tone(frequency, duration, start, volume = .7) {
  if (!audioContext || !masterGain || !unlocked || !soundEnabled()) return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + .008);
  gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
  oscillator.connect(gain).connect(masterGain);
  oscillator.start(start);
  oscillator.stop(start + duration + .02);
}

export function playGameSound(action) {
  if (!audioContext || !unlocked || !soundEnabled()) return;
  const now = audioContext.currentTime;
  if (action === 'defend') {
    tone(220, .07, now, .55);
    tone(294, .09, now + .055, .45);
  } else if (action === 'transfer') {
    tone(246, .07, now, .5);
    tone(370, .1, now + .06, .45);
  } else if (action === 'take') {
    tone(150, .1, now, .55);
  } else if (action === 'pass') {
    tone(260, .08, now, .4);
    tone(330, .1, now + .05, .3);
  } else if (action === 'start') {
    tone(294, .08, now, .3);
    tone(392, .12, now + .06, .25);
  } else if (action === 'attack') {
    tone(205, .06, now, .5);
  } else if (action === 'play') {
    tone(232, .06, now, .45);
    tone(310, .08, now + .045, .3);
  } else if (action === 'draw') {
    tone(175, .09, now, .35);
  } else if (action === 'chooseColor') {
    tone(330, .07, now, .35);
    tone(440, .09, now + .06, .3);
  } else if (action === 'callUno') {
    tone(392, .07, now, .4);
    tone(494, .07, now + .06, .4);
    tone(587, .12, now + .12, .45);
  } else if (action === 'your-turn') {
    tone(392, .08, now, .3);
    tone(523, .12, now + .07, .3);
  }
}
