# Test pictures

Two made-up 320×96 screens, rendered by Chromium at device scale 1 and saved as JPEG at quality 80, the way `snap`
writes them.

A balance:

- `balance.jpg`: the screen, "−1,250.00 DKK".
- `balance-edge-noise.jpg`: the same picture after random jitter of up to ±20 on the pixels along the sidebar's
  edge (x 94–101), re-encoded as JPEG at quality 80. This is the noise that made untouched screens read as changed.
- `balance-no-minus.jpg`: rendered with "1,250.00": the minus sign is gone.
- `balance-comma.jpg`: rendered with "−1,250,00": the decimal point became a comma, five pixels at this size.

A button:

- `connect.jpg`: "Connect calendar" with a 14-pixel icon in front.
- `connect-no-icon.jpg`: the same button without its icon, as when a picture is taken before the icon loads.
