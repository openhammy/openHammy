"""The film's frame numbers, shared by the picture, the device shots and the sound.

Frame n starts at n / 24 s. The music is 120 BPM, so a beat is 12 frames, an eighth 6 and a bar 48.
Every hard cut sits on an eighth or within a sixteenth before a beat, and the moves inside a shot
land on beats.
"""
FPS = 24
NFRAMES = 828
BEAT = 12
BAR = 48

# ---- Open: one continuous move, no cut
WM_BUILD = 3            # the profile bars start to rise
WM_COLLAPSE = 14        # the bars start to fold into the letters
WM_DONE = 24            # the white wordmark stands
ICON_IN = (24, 31)
SPREAD = (36, 48)       # the wordmark shrinks away while the wall of screens spreads out
KICK_IN = 48
WALL_DIM = (48, 62)
W_ONE, W_HOUSEHOLD, W_EIGHT, W_RIDERS = 84, 90, 108, 114
WALL_OUT = (130, 144)
AVATARS_IN = 134        # first of eight, two frames apart
AVATAR_PICK = (160, 174)

# ---- Demos
CUT_AVATAR = 174
CUT_BUILD = 192
BUILD_WORDS = (192, 195, 198)
CUT_PROFILE = 204
PROFILE_BLOCKS = 3      # frames between blocks
PROFILE_OUT = (230, 240)
CUT_RIDE = 240
GAP_OPEN = (246, 258)
STRIP_TO_LAPTOP = (260, 284)
DEVICE_FIRST, DEVICE_LAST = 260, 392   # the frames with the laptop or the phone in them, rendered in Blender
CUT_PLAN = 288
TYPE_PLAN = 290         # "Plan the week", one character a frame
PLAN_ROWS = (308, 316, 324, 332)   # the week's workouts land in the plan
WHIP = (348, 360)       # the camera whips from the laptop to the phone on the bars
TYPE_ANY = 348          # " on any screen.", one character a frame
SWIPE = (364, 372)      # the phone swipes from Plan to Ride
PUSH = (370, 388)       # push into the phone's power figure
PLAN_TEXT_OUT = (366, 374)

# ---- Run
RIDE_ROLL = (384, 394)  # the power figure rolls into "Ride it."
CUT_HOLD = 405
HOLD_LOCK = 420
CUT_SHIFT = 426
SHIFT_STEPS = (432, 438)
SWAP_RAMP = 444
RAMP_STEP = 2           # frames between glyphs
DIP_1 = (461, 464)      # pure black frames
SYNC_IN = 464
SYNC_LOCK = 480
SYNC_OUT = (483, 485)
DIP_2 = (485, 488)
PAUSE_IN = 488
PAUSE_STOP = 498
CUT_EXPORT = 534
EXPORT_FOLD = (540, 552)
SWAP_UPLOAD = 555
UPLOAD_FILL = (557, 574)
UPLOAD_GO = 576
SWAP_KEEP = 578
KEEP_LAND = 586
KEEP_LID = 588
WIPE = (590, 600)

# ---- Offer, roll call, close
OFFER = 600
TYPE_FREE = 608         # "for free.", one character a frame
FREE_FLASH = (617, 624)
CUT_ROLL = 636
ROLL_STEP = 4           # frames a name: eighth-note triplets
CLOSE = 672
CLOSE_WHITE = (678, 684)
CLOSE_BREAK = 684
STOP = 696              # the wordmark settles and the music stops dead
BLACK = 708

PLAN_A = "Plan the week"
PLAN_B = " on any screen."
ROLL = ["Today", "Plan", "Library", "Ride", "Free ride", "Ramp Test", "History", "Training load", "Backups"]
