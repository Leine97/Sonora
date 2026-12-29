"""Rebuild Sonora's original demo clips with Python 3 and FFmpeg with libflite."""
import json
from pathlib import Path
from subprocess import check_output, run

stories = [
    "At four in the morning the station passed over the dark side of Earth. Nora counted the lights below. There had been seven last night. Tonight there were eight. She leaned closer to the glass. Far below her, on a stretch of ocean where no ship had sailed for years, someone was flashing the old signal for home. Nora turned on the radio and waited. The first voice she heard was her own, reading a weather report she had recorded five years earlier.",
    "Every morning the tide left a sheet of glass on the sand. The children broke it with their boots on the way to school. Only Finn kept a piece. When he held it to the light, he could see the town as it had been a hundred years ago.",
    "The postman knew every door in Bellweather. He knew which hinges squeaked and which dogs would bark. So when he found a blue door between the bakery and the bank, he sat on the curb and read the letter in his hand again.",
    "After the signal stopped, we took turns listening to the empty sky. On my third night I heard a kettle whistle. Then a chair scraped across a floor. Somewhere beyond the moon, someone was making breakfast, and they had left their radio on.",
    "My grandmother planted an apple tree for every child born in the valley. In spring we walked between the rows and she told me their names. At the far end of the orchard stood a small tree with a ribbon tied around its trunk. That one was mine.",
    "The path disappeared into a cloud halfway up the mountain. Our guide took off his boots and tied them to his pack. He said the stone was warm here, even in winter. I slipped off one shoe and felt the heat rise through my toes.",
    "At low water the old road came back. It ran straight across the bay and vanished under the lighthouse. We had an hour before the sea would close over it again. Halfway across we found a bicycle, still upright, with fresh flowers in the basket.",
    "On Sunday I missed my train in Kyoto. I bought a warm sweet potato from a man with a little cart and followed the river north. By the time the rain began I had forgotten where I had planned to go.",
    "To find an owl at night, begin by listening to the smaller birds. A sudden burst of alarm will tell you which tree to watch. Then let your eyes rest on the spaces between the branches. Wait for one of those spaces to move.",
]

if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    durations = []
    for index, story in enumerate(stories):
        clip = root / "public" / f"{index}.mp3"
        run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
             f"flite=voice=slt:text='{story}'",
             "-af", "atempo=0.78", "-ar", "22050", "-b:a", "64k", str(clip)], check=True)
        durations.append(float(check_output(["ffprobe", "-v", "error", "-show_entries",
            "format=duration", "-of", "csv=p=0", str(clip)])))
    (root / "src/durations.json").write_text(json.dumps(durations, indent=2) + "\n")
