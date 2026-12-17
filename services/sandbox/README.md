# services/sandbox

The shared computer: Debian + XFCE desktop on a virtual display.

- Apps: Firefox, LibreOffice Writer, Mousepad, GIMP, terminal
- No accounts, no saved passwords, no mail client
- Only network path is the egress proxy (`infra/proxy`)
- State carries over between rounds (that is the fun), but a clean snapshot is restored
  every 6 hours, on moderation flag, or from the admin kill switch
