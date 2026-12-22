# 烟花音效素材

四套非经典音效由以下现场录音片段与程序生成的气流、余火混制。作者在 Freesound 标注的许可均为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。未使用其他录音。经典原版保持程序合成。

| 文件 | 作品与作者 | 使用范围 |
| --- | --- | --- |
| whistle.pcm | [Whistle and Explosion Single_Firework · Rudmer_Rotteveel](https://freesound.org/people/Rudmer_Rotteveel/sounds/336008/) | 前 1.13 秒，截在爆响前 |
| snap.pcm | [Sharp Explosion 2 (of 5) · Rudmer_Rotteveel](https://freesound.org/people/Rudmer_Rotteveel/sounds/336005/) | 前 0.72 秒，发射及爆裂 |
| shell.pcm | [single firework.wav · johnnyguitar01](https://freesound.org/people/johnnyguitar01/sounds/422079/) | 前 2.40 秒，主爆和户外回声 |

源文件为各作品的 Freesound HQ MP3 试听版本（336008_4921277、336005_4921277、422079_4844309）。用 FFmpeg 从开头截取，最后 80 毫秒线性淡出，转单声道 24000 Hz 小端有符号 16 位裸 PCM。构建时内联，播放无需访问外部服务。

```sh
ffmpeg -i "$input" -t "$duration" -af "afade=t=out:st=$fadeStart:d=0.08" -ar 24000 -ac 1 -f s16le "$output"
```
