import json
import re
import pymupdf

DOC_PATH = "Prefix-Report-24.pdf"
OUT_PATH = "src/data/banknoteCatalog.ts"

LETTER_META = {
    "غ": ("0.5-paper", 0.5, "50 قرشًا", "paper"),
    "ل": ("1-paper", 1, "1 جنيه", "paper"),
    "ك": ("5-paper", 5, "5 جنيهات", "paper"),
    "ف": ("10-paper", 10, "10 جنيهات", "paper"),
    "د": ("10-polymer", 10, "10 جنيهات بوليمر", "polymer"),
    "م": ("20-paper", 20, "20 جنيهًا", "paper"),
    "ط": ("20-polymer", 20, "20 جنيهًا بوليمر", "polymer"),
    "هـ": ("50-paper", 50, "50 جنيهًا", "paper"),
    "ه": ("50-paper", 50, "50 جنيهًا", "paper"),
    "ن": ("100-paper", 100, "100 جنيه", "paper"),
    "ى": ("200-paper", 200, "200 جنيه", "paper"),
    "ي": ("200-paper", 200, "200 جنيه", "paper"),
}

GOV_MAP = {
    "T. Amer": "طارق عامر",
    "H. Abdallah": "حسن عبد الله",
    "H. Abdalla": "حسن عبد الله",
    "H. Ramez": "هشام رامز",
    "F. El-Okdah": "فاروق العقدة",
    "F. El Okdah": "فاروق العقدة",
}

PREFIX_RE = re.compile(r"([0-9\s]+)\s*/\s*([غلكفدمطهـهنىي]+)")
DATE_RE = re.compile(r"(\d{1,2}-[A-Za-z]{3}-(\d{4}))")


def is_purple_or_pink(fill):
    if not fill or len(fill) < 3:
        return False
    r, g, b = fill[0], fill[1], fill[2]
    # Purple/violet or rose highlight boxes in the PDF
    return (r > 0.5 and b > 0.5 and g < 0.85) or (r > 0.85 and g < 0.9 and b > 0.75)


def extract():
    doc = pymupdf.open(DOC_PATH)
    entries = []
    seen = set()

    for page_idx in range(2, len(doc)):
        page = doc[page_idx]
        mid_x = page.rect.width / 2

        highlight_rects = []
        for d in page.get_drawings():
            if is_purple_or_pink(d.get("fill")):
                highlight_rects.append(d["rect"])

        # Collect spans into left/right columns grouped by Y coordinate
        cols = {0: [], 1: []}
        for b in page.get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                for s in l.get("spans", []):
                    txt = s["text"].strip()
                    if not txt:
                        continue
                    x0, y0, x1, y1 = s["bbox"]
                    if y0 < 120 or y0 > 795:
                        continue
                    col = 0 if (x0 + x1) / 2 < mid_x else 1
                    cols[col].append((y0, x0, txt, pymupdf.Rect(s["bbox"])))

        for col_idx in (0, 1):
            spans = sorted(cols[col_idx], key=lambda t: (round(t[0] / 6), t[1]))
            rows = []
            for sp in spans:
                if not rows or abs(sp[0] - rows[-1][0][0]) > 6.5:
                    rows.append([sp])
                else:
                    rows[-1].append(sp)

            for row in rows:
                row_text = " | ".join(s[2] for s in sorted(row, key=lambda t: t[1]))
                m = PREFIX_RE.search(row_text)
                if not m:
                    continue
                raw_num = m.group(1).strip()
                spaced = " " in raw_num
                num_str = re.sub(r"\s+", "", raw_num)
                if not num_str.isdigit():
                    continue
                num_val = int(num_str)
                letter = m.group(2).strip()
                if letter == "ه":
                    letter = "هـ"
                if letter == "ي":
                    letter = "ى"
                if letter not in LETTER_META:
                    continue

                banknote_id, denom, label, substrate = LETTER_META[letter]
                norm_prefix = f"{num_str}/{letter}"

                unseen = "لم ير" in row_text or "مل ير" in row_text or "حتى ميعاد" in row_text
                date_m = DATE_RE.search(row_text)
                issue_date = date_m.group(1) if date_m else ""
                issue_year = int(date_m.group(2)) if date_m else None

                gov_en = ""
                for k in GOV_MAP:
                    if k in row_text:
                        gov_en = k
                        break
                gov_ar = GOV_MAP.get(gov_en, "")

                # Extract remaining fields by removing prefix/date/gov
                cleaned = row_text
                for tok in [m.group(0), issue_date, gov_en]:
                    if tok:
                        cleaned = cleaned.replace(tok, " ")
                parts = [p.strip() for p in cleaned.split("|") if p.strip()]

                watermark = ""
                for w in [
                    "Tutankhamun",
                    "Thutmose III T.2",
                    "Thutmose III",
                    "Khafre",
                    "Sphinx",
                    "Scribe",
                    "Al-Fattah Al-Aleem Mosque",
                    "Mohamed Ali Mosque",
                    "Sultan Hassan",
                    "Abu Hareiba",
                    "Qanibay",
                ]:
                    if w in row_text:
                        watermark = w
                        break

                # Issue number & threads (numeric tokens in parts)
                nums = [p for p in parts if re.fullmatch(r"\d{1,2}|-", p)]
                issue_no = nums[0] if len(nums) > 0 and nums[0] != "-" else ""
                sec_thread = nums[1] if len(nums) > 1 and nums[1] != "-" else ""
                thread_3d = nums[2] if len(nums) > 2 and nums[2] != "-" else ""

                row_rect = row[0][3]
                is_highlighted = any(hr.intersects(row_rect) for hr in highlight_rects)
                is_replacement = is_highlighted or num_val == 999 or (num_val >= 100 and num_val % 100 == 0)

                key = (banknote_id, norm_prefix, issue_date, spaced)
                if key in seen:
                    continue
                seen.add(key)

                entries.append(
                    {
                        "id": banknote_id,
                        "denomination": denom,
                        "label": label,
                        "substrate": substrate,
                        "prefix": norm_prefix,
                        "prefixNumber": num_val,
                        "prefixLetter": letter,
                        "spaced": spaced,
                        "issueDate": issue_date,
                        "issueYear": issue_year,
                        "governor": gov_ar,
                        "governorEn": gov_en,
                        "issueNo": issue_no,
                        "securityThread": sec_thread,
                        "thread3D": thread_3d,
                        "watermark": watermark,
                        "isReplacement": is_replacement,
                        "unseen": unseen,
                    }
                )

    ts = f"""// Auto-extracted from Prefix-Report-24.pdf (Issue 24 — June 15, 2026)
export interface BanknoteCatalogEntry {{
  id: string;
  denomination: number;
  label: string;
  substrate: 'paper' | 'polymer';
  prefix: string;
  prefixNumber: number;
  prefixLetter: string;
  spaced: boolean;
  issueDate: string;
  issueYear: number | null;
  governor: string;
  governorEn: string;
  issueNo: string;
  securityThread: string;
  thread3D: string;
  watermark: string;
  isReplacement: boolean;
  unseen: boolean;
}}

export const banknoteCatalog: BanknoteCatalogEntry[] = {json.dumps(entries, ensure_ascii=False, indent=2)};

const ARABIC_DIGITS: Record<string, string> = {{
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
}};

export function normalizePrefixInput(raw: string): string {{
  const converted = raw.replace(/[٠-٩]/g, (d) => ARABIC_DIGITS[d] ?? d).replace(/\\s+/g, '');
  const m1 = converted.match(/^(\\d+)\\/([غلكفدمطهـهنىي]+)$/);
  if (m1) {{
    let letter = m1[2]!;
    if (letter === 'ه') letter = 'هـ';
    if (letter === 'ي') letter = 'ى';
    return `${{Number(m1[1])}}/${{letter}}`;
  }}
  const m2 = converted.match(/^([غلكفدمطهـهنىي]+)\\/(\\d+)$/);
  if (m2) {{
    let letter = m2[1]!;
    if (letter === 'ه') letter = 'هـ';
    if (letter === 'ي') letter = 'ى';
    return `${{Number(m2[2])}}/${{letter}}`;
  }}
  return converted;
}}

export function lookupCatalogByPrefix(rawPrefix: string, banknoteId?: string): BanknoteCatalogEntry[] {{
  const norm = normalizePrefixInput(rawPrefix);
  if (!norm) return [];
  return banknoteCatalog.filter(
    (entry) => entry.prefix === norm && (!banknoteId || entry.id === banknoteId),
  );
}}

export function getCatalogSummary(banknoteId: string) {{
  const rows = banknoteCatalog.filter((e) => e.id === banknoteId && !e.unseen);
  const replacements = rows.filter((e) => e.isReplacement).map((e) => e.prefix);
  const watermarks = Array.from(new Set(rows.map((e) => e.watermark).filter(Boolean)));
  const governors = Array.from(new Set(rows.map((e) => e.governor).filter(Boolean)));
  return {{
    totalEntries: rows.length,
    samplePrefixes: rows.slice(0, 6).map((e) => e.prefix),
    replacementPrefixes: Array.from(new Set(replacements)).slice(0, 8),
    watermarks,
    governors,
  }};
}}
"""
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        f.write(ts)
    print(f"Extracted {len(entries)} catalog entries into {OUT_PATH}")
    by_id = {}
    for e in entries:
        by_id[e["id"]] = by_id.get(e["id"], 0) + 1
    print("By denomination:", by_id)


if __name__ == "__main__":
    extract()
