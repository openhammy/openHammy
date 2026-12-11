# Planned workouts on a watch or bike computer

You can get the workouts in your Plan onto a Garmin watch or bike computer. There are two ways. Neither
needs you, or openHammy, to apply to Garmin for anything.

## Through intervals.icu

openHammy puts the workouts you plan on your [intervals.icu](intervals.md) calendar. intervals.icu can
send your calendar's workouts on to Garmin Connect, which syncs them to the device, using your own Garmin
permission. openHammy never talks to Garmin.

1. Connect intervals.icu in **Profile › intervals.icu** (see [intervals.md](intervals.md)).
2. On intervals.icu open **Settings**, then the **Garmin** connection, tick **Upload planned workouts**,
   and allow it when Garmin asks.
3. Plan a workout in openHammy. It reaches your calendar, and from there Garmin Connect and the device.

What to expect:

- intervals.icu sends the **next 7 days** of workouts, and sends changes to them, so a workout planned
  further ahead reaches the device when its day comes into range.
- Workouts planned **before you ticked the box** reach Garmin only after their next change. Move one to
  another day and back, or edit it, to send it.
- Whether intervals.icu passes on workouts that another app (openHammy) put on your calendar, and how it
  writes the targets (watts or a percentage of FTP), is intervals.icu's behaviour. Check one workout on
  your device the first time.
- This depends on intervals.icu's own Garmin feature and its terms, which can change. If it stops, use the
  cable route below.

## By cable, as a FIT file

This needs no account at all.

1. In **Plan**, open the workout and choose **Export as FIT** in its **⋯** menu. Your browser saves a
   `.fit` workout file.
2. Connect the device to the computer with its USB cable.
3. Copy the file into the device's `GARMIN/NewFiles` folder (on some devices `Garmin/NewFiles`).
4. Eject the device. The workout appears in its **Workouts** list.

The file holds the workout's steps with power targets in percent of FTP (watts for a fixed-watts
workout), so the device needs your FTP set to show watts. The Library has the same **Export as FIT**.
Garmin Connect's website imports only activities, not workout files, so uploading the file there does
not work.
