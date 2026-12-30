# Whiten and band-pass the GW150914 strain (LIGO Open Science Center tutorial files), as in the LOSC tutorial.
import sys, h5py, numpy as np
from scipy import signal
d = sys.argv[1]
def load(f):
    with h5py.File(f, 'r') as h:
        s = h['strain/Strain'][()]; ts = h['strain/Strain'].attrs['Xspacing']; t0 = h['meta/GPSstart'][()]
    return s, ts, t0
H, dt, t0 = load(d + '/H-H1_LOSC_4_V2-1126259446-32.hdf5')
L, _, _ = load(d + '/L-L1_LOSC_4_V2-1126259446-32.hdf5')
fs = int(round(1 / dt)); t = t0 + np.arange(len(H)) * dt
tevent = 1126259462.44
def whiten(x):
    f, psd = signal.welch(x, fs=fs, nperseg=4 * fs)
    X = np.fft.rfft(x * signal.windows.tukey(len(x), 0.1))
    fr = np.fft.rfftfreq(len(x), dt)
    W = X / np.sqrt(np.interp(fr, f, psd) / dt / 2)
    return np.fft.irfft(W, n=len(x))
def band(x):
    b, a = signal.butter(4, [35 / (fs / 2), 350 / (fs / 2)], btype='band')
    return signal.filtfilt(b, a, x)
Hw, Lw = band(whiten(H)), band(whiten(L))
sel = (t > tevent - 0.25) & (t < tevent + 0.05)
# Livingston, shifted by 7 ms and inverted (the detectors' orientations), lines up with Hanford
shift = int(round(0.007 * fs))
Ls = -np.roll(Lw, shift)
scale = np.max(np.abs(Hw[sel]))
print('time_s,hanford,livingston')
for ti, h, l in zip(t[sel] - tevent, Hw[sel] / scale, Ls[sel] / scale):
    print(f'{ti:.5f},{h:.4f},{l:.4f}')
