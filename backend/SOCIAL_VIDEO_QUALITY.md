# Rider Social video quality rollout

The default remains the existing 1280-pixel long-edge H.264 profile. The server-side experimental `SOCIAL_VIDEO_QUALITY=hd` setting selects a 1920-pixel long-edge profile (1080×1920 for 9:16 material, 1920×1080 for 16:9), CRF 22, 8 Mbit/s video VBV maximum, 16 Mbit buffer, up to 60 fps, AAC stereo and fast-start MP4. Smaller sources are not enlarged. The bitrate limit is a rate-control target, not a guaranteed fixed filesize. The 80 MiB processed-output check is a separate hard acceptance limit before loading bytes into memory, not a disk quota. Existing 60-second duration and one-running/two-queued processing limits remain. No client-provided setting can turn HD on.

The same server decoder, private storage, metadata stripping, poster and sampled-frame checks, access policies and existing upload byte limits apply. Existing files are not rewritten. No production setting has been changed. This is not adaptive streaming or a full HDR colour-management solution.

Before enabling HD: measure 60-second helmet footage at 30/60 fps, landscape/portrait/rotated sources, HEVC and HDR compatibility, CPU/RSS/temp disk, queue wait times, existing ride/voice latency, upload deadlines, scanner cost and playback across iPhone/Android/installed PWA. Keep standard mode if any resource or quality threshold is not met. Roll back by removing the setting. No paid services added.

Local synthetic FFmpeg 7.1.5 command verification: 1080×1920 at 60 fps, and 320×240 at 30 fps with no enlargement, both H.264. These are short synthetic codec checks, not complete application or production load tests.
