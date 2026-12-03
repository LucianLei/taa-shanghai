"""Archive Shanghai's publicly listed Today at Apple sessions in monthly JSON files."""
import concurrent.futures
import json
import re
import time
from datetime import datetime, timedelta
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("Asia/Shanghai")
DATA = Path(__file__).resolve().parents[1] / "docs" / "data"
STORES = [
    ("R705", "qibao", "七宝"), ("R678", "jingan", "静安"),
    ("R401", "shanghaiiapm", "上海环贸 iapm"), ("R359", "nanjingeast", "南京东路"),
    ("R390", "hongkongplaza", "香港广场"), ("R389", "pudong", "浦东"),
    ("R683", "globalharbor", "环球港"), ("R581", "wujiaochang", "五角场"),
]
SOURCE = "https://www.apple.com.cn/today/calendar/{slug}/?sn={number}"


def load(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def save(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n")
    temporary.replace(path)


def clean(value):
    return " ".join(value.replace("\u2060", "").replace("\u200b", "").split())


def parse(html, number, today):
    records = re.findall(r"self\.__next_f\.push\((\[1,.*?\])\)</script>", html, re.S)
    payload = "".join(json.loads(record)[1] for record in records)
    marker = re.search(r'"initialData"\s*:\s*(?=\{\s*"calendarDates")', payload)
    if not marker:
        raise ValueError("缺少公开课表")
    data = json.JSONDecoder().raw_decode(payload[marker.end():])[0]
    if number not in data.get("stores", {}):
        raise ValueError("门店编号不匹配")
    days = {}
    for entry in data["calendarDates"]:
        day = datetime.fromtimestamp(entry["startDate"] / 1000, ZONE).date()
        sessions = {}
        for identifier in entry["scheduleIds"]:
            raw = data["schedules"][identifier]
            begin = datetime.fromtimestamp(raw["startTime"] / 1000, ZONE)
            end = datetime.fromtimestamp(raw["endTime"] / 1000, ZONE)
            if raw["storeNum"] != number or begin.date() != day or end <= begin:
                raise ValueError("场次日期或门店异常")
            course = data["courses"][raw["courseId"]]
            sessions[identifier] = {
                "title": clean(course.get("name") or course["title"]),
                "start": begin.strftime("%H:%M"),
                "end": end.strftime("%H:%M"),
                "minutes": int((end - begin).total_seconds() // 60),
                "type": course.get("programType", ""),
                "status": raw.get("status", ""),
            }
        days[day.isoformat()] = sessions
    wanted = (today + timedelta(days=6)).isoformat()
    if not 7 <= len(days) <= 21 or wanted not in days:
        raise ValueError("官网课表范围异常或缓存过期")
    return days


def collect(store, today):
    number, slug, _ = store
    url = SOURCE.format(slug=slug, number=number)
    for attempt in range(2):
        try:
            request = Request(url, headers={
                "User-Agent": "Mozilla/5.0", "Accept": "text/html", "Accept-Language": "zh-CN"
            })
            with urlopen(request, timeout=22) as response:
                return number, parse(response.read().decode("utf-8"), number, today), None
        except (OSError, ValueError, KeyError, TypeError, OverflowError) as exc:
            error = str(exc)[:160]
            if attempt == 0:
                time.sleep(2)
    return number, {}, error


def archive():
    now = datetime.now(ZONE)
    timestamp = now.isoformat(timespec="seconds")
    today = now.date().isoformat()
    DATA.mkdir(parents=True, exist_ok=True)
    index = load(DATA / "index.json", {})
    months = {}
    results = index.get("results", {})
    success = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for number, incoming, error in pool.map(lambda store: collect(store, now.date()), STORES):
            previous = results.get(number, {})
            results[number] = {"lastSuccess": timestamp if not error else previous.get("lastSuccess"),
                               "error": error}
            print(number, sum(map(len, incoming.values())) if not error else error, flush=True)
            if error:
                continue
            success += 1
            for day, sessions in incoming.items():
                if day < today:
                    continue
                month = day[:7]
                if month not in months:
                    months[month] = load(DATA / f"{month}.json", {})
                day_data = months[month].setdefault(day, {})
                record = day_data.setdefault(number, {"checked": timestamp, "sessions": {}})
                record["checked"] = timestamp
                saved = record["sessions"]
                for identifier, session in saved.items():
                    if identifier not in sessions and (day > today or session["start"] > now.strftime("%H:%M")):
                        session["removed"] = True
                saved.update(sessions)
    for month, data in months.items():
        save(DATA / f"{month}.json", data)
    available = sorted(entry.stem for entry in DATA.glob("????-??.json"))
    save(DATA / "index.json", {
        "attempted": timestamp,
        "firstArchiveDay": index.get("firstArchiveDay") or (today if success else None),
        "months": available,
        "stores": [{"id": n, "name": name, "url": SOURCE.format(slug=slug, number=n)}
                   for n, slug, name in STORES],
        "results": results,
    })
    return success


if __name__ == "__main__":
    count = archive()
    print(f"上海门店抓取成功 {count}/{len(STORES)}")
    if count == 0:
        raise SystemExit(1)
