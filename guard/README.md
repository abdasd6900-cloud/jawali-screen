# حارس شاشة جوالي (Android)

The phone side of «شاشة جوالي» (owner, 20/12): keeps developer options, USB / wireless debugging, «no authorization
timeout», its own wireless-debugging link (paired again by itself), the chosen apps' permissions, and Samsung's Auto
Blocker off — by itself; asks «شاشة جوالي» on the computer to unlock the phone (the PIN stays on the computer).

- Installed and given its rights from «شاشة جوالي ← الصيانة ← حارس الجوال» (pm install, pm grant WRITE_SECURE_SETTINGS,
  its accessibility service, battery exemption, this computer's key fingerprint, the home network).
- Commands: `am broadcast -f 0x20 -a net.sahabpos.jawali.guard.CMD -n net.sahabpos.jawali.guard/.CmdReceiver --es do fix`
  (protect / unprotect --es pkg P, pair, autoblocker, trust_fp --es fp F, trust_ssid, untrust). Only the shell may send them.
- State and log: `dumpsys activity service net.sahabpos.jawali.guard/.GuardService` (Sahab copies the log into its own).
- Built and signed by the private Sahab repo (`.github/workflows/build-guard.yml`, run by hand): its signing key is made
  once by that build and kept in the private storage bucket (never in a repo); the APK + .sha256 go to the public bucket
  «downloads» (guard/JawaliGuard.apk), where «شاشة جوالي» downloads it and checks the SHA-256.
