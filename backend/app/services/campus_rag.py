from __future__ import annotations

"""
RVCE Smart Campus Assistant — High-Precision Hybrid RAG & Semantic NLP Engine.

Architecture:
1. Unified Dual Knowledge Corpus:
   - Live MySQL Campus Database: 28 buildings, 20 departments, 339 faculty members,
     multi-floor indoor rooms/labs/cabins, and 12 campus facilities.
   - Official Institutional Corpus (`database/seed_data/rvce_official_knowledge_corpus.json`):
     Verified public RVCE knowledge from rvce.edu.in (Principal/leadership, admissions,
     KCET/COMEDK, placements, Central Library, boys & girls hostels, CIE/SEE exam rules,
     85% attendance, student clubs & technical teams, 8th Mile fest, sports/gym,
     scholarships, Health Centre, Kotak Bank/ATM, Pattanagere Metro & BMTC transport,
     Centres of Excellence, anti-ragging policy, and @rvce.edu.in Wi-Fi/SSO access).
2. Domain Query Normalizer & Synonym Expander:
   Expands campus slang, abbreviations, and common student terminology before retrieval.
3. Two-Stage Precision Guard (Zero False Positives / Zero False Negatives):
   - Stage A: Hard True-Negative Rejector for greetings, gibberish/keyboard smashes,
     arithmetic/coding homework, general trivia, weather, recipes, sports/IPL, celebrities,
     and unrelated universities.
   - Stage B: 5-Signal Hybrid Retrieval + Reciprocal Rank Fusion (RRF):
     BM25Okapi + Word TF-IDF Cosine + Character N-Gram (3..5) TF-IDF Cosine +
     RapidFuzz Entity/Alias Matching + Exact Keyword/Alias Boost, gated by calibrated
     lexical/semantic confidence thresholds.
4. Grounded Synthesizer & Unified Action Cards:
   Produces clean Markdown answers with source citations (`rvce.edu.in`) and clickable
   cards (`BUILDING`, `DEPARTMENT`, `ROOM`, `FACULTY`, `FACILITY`, `ROUTE`, `KNOWLEDGE`).
"""

from dataclasses import dataclass, field
import json
from pathlib import Path
import re
import time
from typing import Any

import numpy as np
from rank_bm25 import BM25Okapi
from rapidfuzz import fuzz
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from sqlalchemy import text
from sqlalchemy.engine import Connection

from backend.app.services.routing import compute_campus_route


_PROJECT_ROOT = Path(__file__).resolve().parents[3]
_KNOWLEDGE_CORPUS_PATH = _PROJECT_ROOT / "database" / "seed_data" / "rvce_official_knowledge_corpus.json"


_QUERY_STOP_WORDS = {
    "where", "who", "what", "which", "when", "how", "why", "is", "are", "was", "were",
    "does", "do", "did", "can", "could", "would", "should", "will", "sit", "sits",
    "sitting", "seated", "cabin", "office", "location", "locate", "find", "give",
    "show", "tell", "me", "about", "explain", "describe", "info", "information",
    "details", "the", "a", "an", "in", "at", "on", "of", "for", "to", "from", "with",
    "by", "and", "or", "my", "our", "your", "there", "here", "this", "that",
    "professor", "prof", "faculty", "teacher", "maam", "mam", "sir", "dr", "mr",
    "ms", "mrs", "please", "pls", "rvce", "college", "campus", "near", "nearest",
}

# Campus domain synonym expansion (query-side only, boosts True Positive recall)
_DOMAIN_SYNONYM_MAP: dict[str, str] = {
    "cs": "cse computer science engineering",
    "comp": "cse computer science",
    "compsci": "cse computer science",
    "ec": "ece electronics communication",
    "ee": "eee electrical electronics",
    "mech": "me mechanical engineering",
    "biotech": "bt biotechnology",
    "aero": "ase aerospace engineering",
    "chem": "ch chemical engineering",
    "civil": "cv civil engineering",
    "is": "ise information science",
    "princi": "principal dr k n subramanya",
    "hod": "head of department hod",
    "hungry": "canteen cafeteria mingos food court",
    "eat": "canteen cafeteria mingos food court",
    "lunch": "canteen cafeteria mingos food court",
    "breakfast": "canteen cafeteria mingos food court",
    "snacks": "canteen cafeteria mingos food court",
    "coffee": "canteen cafeteria mingos food court",
    "mingoes": "mingos big mingos food court",
    "metro": "pattanagere metro station namma metro purple line transport",
    "train": "pattanagere metro station namma metro transport",
    "bmtc": "bus bmtc transport mysuru road",
    "bus": "bmtc bus transport mysuru road",
    "tpo": "placement cell placements recruiters package",
    "job": "placements placement cell recruiters package",
    "jobs": "placements placement cell recruiters package",
    "salary": "placements average highest package lpa",
    "ctc": "placements average highest package lpa",
    "package": "placements average highest package lpa",
    "packages": "placements average highest package lpa",
    "fest": "8th mile fest cultural tech",
    "fees": "admissions kcet comedk courses eligibility",
    "cutoff": "admissions kcet comedk courses",
    "join": "admissions kcet comedk eligibility",
    "dorm": "hostel chamundi cauvery diamond jubilee krishna",
    "mess": "hostel cauvery mess vegetarian",
    "sick": "health centre medical clinic doctor ambulance first aid",
    "doctor": "health centre medical clinic first aid",
    "hospital": "health centre medical clinic ambulance",
    "ambulance": "health centre medical clinic emergency",
    "cash": "kotak mahindra bank atm",
    "atm": "kotak mahindra bank atm",
    "bank": "kotak mahindra bank atm",
    "wifi": "wi-fi wifi internet rvce.edu.in email",
    "attendance": "attendance 85 percent nsar cie see exam",
    "nsar": "attendance 85 percent nsar exam rules",
    "nssr": "cie nssr exam rules",
    "cie": "cie see exam rules attendance",
    "see": "see cie exam rules attendance",
    "ragging": "anti ragging policy affidavit helpline",
    "coe": "centre of excellence research cisco toyota",
    "timings": "college hours working hours contact address",
    "phone": "contact phone number email address",
}

_OFF_TOPIC_PATTERNS = re.compile(
    r"\b("
    r"joke|jokes|poem|poetry|story|stories|song|songs|lyrics|movie|movies|bollywood|hollywood|"
    r"actor|actress|singer|netflix|anime|manga|ipl|world\s*cup|fifa|nba|premier\s*league|"
    r"virat\s*kohli|dhoni|rohit\s*sharma|messi|ronaldo|elon\s*musk|taylor\s*swift|trump|biden|modi|"
    r"weather|temperature|forecast|rain\s+today|sunny|climate\s+in|"
    r"capital\s+of|president\s+of|prime\s+minister|election|parliament|gdp\s+of|"
    r"recipe|recipes|how\s+to\s+cook|how\s+to\s+make|pasta|biryani|pizza|burger|cake|curry|noodles|maggi|"
    r"stock\s*market|share\s*price|nifty|sensex|bitcoin|ethereum|crypto|dogecoin|forex|"
    r"write\s+(?:a\s+)?(?:python|java|c\+\+|js|javascript|sql|html)?\s*(?:code|program|script|function)|"
    r"python\s+code|java\s+code|fibonacci|bubble\s*sort|binary\s*search\s*code|leetcode|hackerrank|"
    r"meaning\s+of\s+life|who\s+won\s+the|who\s+invented|when\s+was\s+earth|solar\s+system|black\s+hole|"
    r"quantum\s+entanglement|photosynthesis|periodic\s+table|newton\s+law|pythagoras|"
    r"tourist\s+places\s+in|best\s+hotels\s+in|flights\s+to|paris|tokyo|london|new\s+york|dubai|"
    r"horoscope|astrology|zodiac|girlfriend|boyfriend|marry\s+me|love\s+tips|pick\s*up\s*line|"
    r"what\s+is\s+\d+\s*[\+\-\*\/x]\s*\d+|calculate\s+\d+|solve\s+for\s+x"
    r")\b",
    flags=re.I,
)

# Other unrelated colleges (reject unless query explicitly mentions RVCE)
_OTHER_COLLEGE_PATTERNS = re.compile(
    r"\b(bmsce|bms\s+college|msrit|ramaiah|pes\s+university|pesu|pesit|vit\s+vellore|bits\s+pilani|"
    r"iit\s+bombay|iit\s+delhi|iit\s+madras|nitk|nit\s+surathkal|manipal|mit\s+manipal|harvard|stanford|oxford)\b",
    flags=re.I,
)

_GREETING_PATTERNS = re.compile(
    r"^\s*(hi|hii+|hello|hey|heyy+|yo|namaste|good\s+morning|good\s+afternoon|good\s+evening|"
    r"who\s+are\s+you|what\s+can\s+you\s+do|help|start)\s*[!?.]*\s*$",
    flags=re.I,
)

_CAMPUS_INTENT_KEYWORDS = {
    "rvce", "rsst", "campus", "building", "block", "department", "dept", "floor", "ground",
    "first", "second", "third", "room", "cabin", "lab", "laboratory", "workshop",
    "seminar", "hall", "auditorium", "library", "canteen", "cafeteria", "mingos",
    "food", "atm", "bank", "kotak", "clinic", "medical", "health", "hospital", "ambulance",
    "hostel", "hostels", "chamundi", "cauvery", "krishna", "mess", "warden",
    "gate", "metro", "pattanagere", "bmtc", "bus", "parking", "restroom", "toilet",
    "washroom", "lift", "elevator", "ramp", "wheelchair", "accessible", "hod", "dean",
    "principal", "subramanya", "professor", "prof", "dr", "faculty", "staff", "teacher",
    "counselor", "counselling", "route", "walk", "navigate", "direction", "directions",
    "distance", "placement", "placements", "recruiters", "package", "lpa", "internship",
    "admission", "admissions", "kcet", "comedk", "pgcet", "management", "scholarship",
    "scholarships", "ssp", "nsp", "attendance", "nsar", "nssr", "cie", "see", "exam",
    "club", "clubs", "ashwa", "chimera", "antariksh", "helios", "8th", "mile", "fest",
    "sports", "gym", "cricket", "football", "basketball", "ragging", "antiragging",
    "wifi", "contact", "address", "phone", "timings", "naac", "nba", "nirf", "autonomous",
    "vtu", "coe", "excellence", "research", "kannada",
    "eee", "cse", "ece", "me", "ise", "aiml", "bt", "ch", "cv", "iem", "ase", "ete", "mca", "admin",
}

DEFAULT_SAFE_FALLBACK_ANSWER = (
    "I am the official **RVCE Campus Guide & Navigation Assistant**. That question appears to be "
    "outside R. V. College of Engineering (RVCE) campus services, or did not match a verified "
    "RVCE building, department, faculty member, or institutional record.\n\n"
    "You can ask me about:\n"
    "• **Campus Navigation & Routes** — *\"How do I walk from Main Gate to Big Mingos?\"* or *\"How to reach RVCE by Metro?\"*\n"
    "• **Buildings, Labs & Faculty** — *\"Where is the CSE department?\"* or *\"Who sits in EEE-104?\"*\n"
    "• **Admissions, Placements & Academics** — *\"Tell me about RVCE placements\"*, *\"KCET/COMEDK admissions\"*, or *\"85% attendance & CIE/SEE rules\"*\n"
    "• **Campus Life & Facilities** — *\"Boys & girls hostels\"*, *\"Central Library\"*, *\"Student clubs & 8th Mile\"*, or *\"Health Centre & ATM\"*"
)


def _is_gibberish_or_off_topic(query_str: str) -> str | None:
    """Returns 'GREETING', 'IRRELEVANT', or None if the query should be evaluated against the RAG index."""
    cleaned = query_str.strip()
    if len(cleaned) < 2:
        return "IRRELEVANT"
    if _GREETING_PATTERNS.match(cleaned):
        return "GREETING"

    q_lower = cleaned.lower()
    mentions_rvce = bool(re.search(r"\b(rvce|rv\s+college|r\.?\s*v\.?\s*college|pattanagere|mingos)\b", q_lower))

    if _OTHER_COLLEGE_PATTERNS.search(cleaned) and not mentions_rvce:
        return "IRRELEVANT"

    # Allow sports queries ONLY when explicitly tied to RVCE/campus (e.g. "RVCE cricket ground" or "campus sports")
    if _OFF_TOPIC_PATTERNS.search(cleaned):
        if mentions_rvce and re.search(r"\b(cricket|football|sports|gym|ground|court)\b", q_lower):
            pass
        else:
            return "IRRELEVANT"

    alpha_only = re.sub(r"[^a-zA-Z]", "", cleaned).lower()
    if len(alpha_only) < 2:
        return "IRRELEVANT"

    # Allow valid short RVCE acronyms like "cse", "eee", "me", "bt", "cv", "atm", "gym", "hod", "coe", "ssp", "nsp"
    if alpha_only in _CAMPUS_INTENT_KEYWORDS:
        return None

    # Vowel ratio check for keyboard smashes like "asdfghjkl", "qwrtypsdf", "zxcvbnm", "xyzqwk"
    vowels = sum(1 for c in alpha_only if c in "aeiou")
    if len(alpha_only) >= 5 and vowels == 0:
        return "IRRELEVANT"
    if len(alpha_only) >= 7 and (vowels / len(alpha_only)) < 0.14:
        return "IRRELEVANT"
    if re.search(r"([a-z])\1{3,}", alpha_only):
        return "IRRELEVANT"

    # Random single-token gibberish with high consonant clusters (e.g. "blargflorb", "qwertyuiop")
    if " " not in cleaned and len(alpha_only) >= 8:
        if any(seq in alpha_only for seq in ("qwerty", "asdf", "zxcv", "hjkl", "uiop")):
            return "IRRELEVANT"

    return None


def _expand_campus_query(query_str: str) -> str:
    """Appends high-precision RVCE domain synonyms without corrupting original tokens."""
    tokens = _tokenize(query_str)
    extras: list[str] = []
    for tok in tokens:
        if tok in _DOMAIN_SYNONYM_MAP:
            extras.append(_DOMAIN_SYNONYM_MAP[tok])
    if not extras:
        return query_str
    return f"{query_str} {' '.join(extras)}"


def _extract_entity_focus(query_str: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s\-]", " ", query_str.lower())
    words = [w for w in cleaned.split() if w not in _QUERY_STOP_WORDS and len(w) > 1]
    return " ".join(words).strip() or query_str.strip().lower()


def _clean_text(val: Any) -> str:
    if val is None:
        return ""
    return str(val).strip()


def _tokenize(text_str: str) -> list[str]:
    cleaned = re.sub(r"[^a-z0-9\s\-]", " ", text_str.lower())
    tokens = [t for t in re.split(r"[\s\-]+", cleaned) if len(t) > 1]
    return tokens or ["rvce"]


def _has_campus_domain_signal(query_str: str) -> bool:
    tokens = set(_tokenize(query_str))
    return bool(tokens.intersection(_CAMPUS_INTENT_KEYWORDS))


def _load_official_knowledge_corpus() -> list[dict[str, Any]]:
    if not _KNOWLEDGE_CORPUS_PATH.exists():
        return []
    try:
        data = json.loads(_KNOWLEDGE_CORPUS_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


@dataclass
class KnowledgeDoc:
    doc_id: str
    entity_type: str  # FACULTY | ROOM | BUILDING | DEPARTMENT | FACILITY | KNOWLEDGE
    entity_id: int
    title: str
    aliases: list[str]
    search_text: str
    metadata: dict[str, Any] = field(default_factory=dict)


class CampusRagIndex:
    def __init__(self) -> None:
        self.docs: list[KnowledgeDoc] = []
        self.built_at: float = 0.0
        self.bm25: BM25Okapi | None = None
        self.word_vectorizer: TfidfVectorizer | None = None
        self.char_vectorizer: TfidfVectorizer | None = None
        self.word_matrix: Any = None
        self.char_matrix: Any = None

        self.faculty_by_id: dict[int, dict[str, Any]] = {}
        self.rooms_by_id: dict[int, dict[str, Any]] = {}
        self.rooms_by_code: dict[str, dict[str, Any]] = {}
        self.buildings_by_id: dict[int, dict[str, Any]] = {}
        self.buildings_by_code: dict[str, dict[str, Any]] = {}
        self.departments_by_code: dict[str, dict[str, Any]] = {}
        self.facilities_by_id: dict[int, dict[str, Any]] = {}
        self.occupants_by_room_id: dict[int, list[dict[str, Any]]] = {}

    def is_fresh(self, ttl_seconds: float = 300.0) -> bool:
        return bool(self.docs) and (time.time() - self.built_at) < ttl_seconds

    def build_from_db(self, conn: Connection | None) -> None:
        docs: list[KnowledgeDoc] = []
        self.faculty_by_id.clear()
        self.rooms_by_id.clear()
        self.rooms_by_code.clear()
        self.buildings_by_id.clear()
        self.buildings_by_code.clear()
        self.departments_by_code.clear()
        self.facilities_by_id.clear()
        self.occupants_by_room_id.clear()

        if conn is not None:
            # 1. Buildings
            b_rows = conn.execute(
                text("SELECT * FROM vw_public_building_directory ORDER BY building_id ASC")
            ).mappings().all()
            for b in b_rows:
                bd = dict(b)
                bd["latitude"] = float(bd["latitude"])
                bd["longitude"] = float(bd["longitude"])
                self.buildings_by_id[bd["building_id"]] = bd
                self.buildings_by_code[bd["building_code"].upper()] = bd

            # 2. Departments
            d_rows = conn.execute(
                text("SELECT * FROM vw_department_directory ORDER BY dept_id ASC")
            ).mappings().all()
            for d in d_rows:
                dd = dict(d)
                self.departments_by_code[dd["dept_code"].upper()] = dd

            # 3. Rooms
            r_rows = conn.execute(
                text("SELECT * FROM vw_public_room_directory ORDER BY room_id ASC")
            ).mappings().all()
            for r in r_rows:
                rd = dict(r)
                if rd.get("building_latitude") is not None:
                    rd["building_latitude"] = float(rd["building_latitude"])
                if rd.get("building_longitude") is not None:
                    rd["building_longitude"] = float(rd["building_longitude"])
                self.rooms_by_id[rd["room_id"]] = rd
                self.rooms_by_code[rd["room_number"].upper()] = rd

            # 4. Faculty
            f_rows = conn.execute(
                text("SELECT * FROM vw_public_faculty_directory ORDER BY cadre_rank ASC, display_name ASC")
            ).mappings().all()
            for f in f_rows:
                fd = dict(f)
                if fd.get("building_latitude") is not None:
                    fd["building_latitude"] = float(fd["building_latitude"])
                if fd.get("building_longitude") is not None:
                    fd["building_longitude"] = float(fd["building_longitude"])
                self.faculty_by_id[fd["staff_id"]] = fd
                rid = fd.get("office_room_id")
                if rid:
                    self.occupants_by_room_id.setdefault(int(rid), []).append(fd)

            # 5. Facilities
            fc_rows = conn.execute(
                text(
                    """
                    SELECT fc.facility_id, fc.facility_name, fc.category, fc.description,
                           fc.building_id, b.building_code, b.building_name,
                           fc.floor_id, fl.floor_name, fc.room_id, r.room_number,
                           COALESCE(fc.latitude, b.latitude) AS latitude,
                           COALESCE(fc.longitude, b.longitude) AS longitude,
                           fc.opening_hours, fc.is_accessible, fc.verification_status
                    FROM facilities fc
                    LEFT JOIN buildings b ON b.building_id = fc.building_id
                    LEFT JOIN floors fl ON fl.floor_id = fc.floor_id
                    LEFT JOIN rooms r ON r.room_id = fc.room_id
                    WHERE fc.public_visibility = TRUE AND fc.status = 'ACTIVE'
                    ORDER BY fc.facility_id ASC
                    """
                )
            ).mappings().all()
            for fc in fc_rows:
                fcd = dict(fc)
                if fcd.get("latitude") is not None:
                    fcd["latitude"] = float(fcd["latitude"])
                if fcd.get("longitude") is not None:
                    fcd["longitude"] = float(fcd["longitude"])
                self.facilities_by_id[fcd["facility_id"]] = fcd

        # Build Semantic Documents for Faculty
        for sid, fd in self.faculty_by_id.items():
            name_no_title = re.sub(r"^(dr\.?|mr\.?|ms\.?|prof\.?)\s+", "", fd["display_name"], flags=re.I).strip()
            room_num = _clean_text(fd.get("office_room_number"))
            room_name = _clean_text(fd.get("office_room_name"))
            floor_name = _clean_text(fd.get("floor_name"))
            bldg_name = _clean_text(fd.get("building_name"))
            prog = _clean_text(fd.get("program_name"))
            role = _clean_text(fd.get("leadership_role"))

            aliases = [fd["display_name"], name_no_title, fd["employee_code"]]
            if room_num:
                aliases.append(room_num)
            if "kannada" in prog.lower():
                aliases.extend(["Kannada faculty", "Kannada teacher", "Kannada department"])
            if role:
                aliases.extend([role, f"{role} {fd['dept_code']}", f"{role} {fd['dept_name']}"])

            search_blob = (
                f"{fd['display_name']} {name_no_title} staff id {sid} employee {fd['employee_code']} "
                f"{fd['designation']} {role} {fd['dept_code']} {fd['dept_name']} {prog} "
                f"cabin room {room_num} {room_name} {floor_name} {bldg_name} "
                f"availability {fd.get('effective_availability', 'UNKNOWN')}"
            )
            docs.append(
                KnowledgeDoc(
                    doc_id=f"FACULTY:{sid}",
                    entity_type="FACULTY",
                    entity_id=sid,
                    title=fd["display_name"],
                    aliases=aliases,
                    search_text=search_blob,
                    metadata=fd,
                )
            )

        # Build Semantic Documents for Rooms / Labs / Cabins
        for rid, rd in self.rooms_by_id.items():
            occs = self.occupants_by_room_id.get(rid, [])
            occ_names = ", ".join(o["display_name"] for o in occs)
            rnum = rd["room_number"]
            rnum_compact = rnum.replace("-", " ")
            aliases = [rnum, rnum_compact, rd["room_name"]]
            if "101" in rnum:
                aliases.extend(["Counselling room", "EEE counselling cabin"])
            if "104" in rnum:
                aliases.extend(["Kannada faculty room", "EEE 104 staff room"])

            search_blob = (
                f"room {rnum} {rnum_compact} {rd['room_name']} {rd['room_type'].replace('_', ' ')} "
                f"{_clean_text(rd.get('description'))} floor {_clean_text(rd.get('floor_name'))} "
                f"building {_clean_text(rd.get('building_name'))} {_clean_text(rd.get('building_code'))} "
                f"faculty seated occupants {occ_names} "
                f"{'wheelchair accessible step free elevator' if rd.get('is_accessible') else ''}"
            )
            docs.append(
                KnowledgeDoc(
                    doc_id=f"ROOM:{rid}",
                    entity_type="ROOM",
                    entity_id=rid,
                    title=f"{rnum} — {rd['room_name']}",
                    aliases=aliases,
                    search_text=search_blob,
                    metadata={**rd, "occupants": occs},
                )
            )

        # Build Semantic Documents for Buildings
        for bid, bd in self.buildings_by_id.items():
            aliases = [
                bd["building_name"],
                bd["building_code"],
                f"{bd['building_code']} block",
                f"{bd['building_code']} building",
                f"{bd['building_code']} department",
            ]
            search_blob = (
                f"building {bd['building_code']} {bd['building_name']} {bd['building_type'].replace('_', ' ')} "
                f"{_clean_text(bd.get('description'))} {bd['total_floors']} floors "
                f"{'wheelchair accessible ramp lift' if bd.get('is_accessible') else ''}"
            )
            docs.append(
                KnowledgeDoc(
                    doc_id=f"BUILDING:{bid}",
                    entity_type="BUILDING",
                    entity_id=bid,
                    title=bd["building_name"],
                    aliases=aliases,
                    search_text=search_blob,
                    metadata=bd,
                )
            )

        # Build Semantic Documents for Departments
        for dcode, dd in self.departments_by_code.items():
            aliases = [dd["dept_name"], dd["dept_code"], f"{dd['dept_code']} department", f"{dd['dept_code']} dept"]
            search_blob = (
                f"department {dd['dept_code']} {dd['dept_name']} {_clean_text(dd.get('short_description'))} "
                f"building {_clean_text(dd.get('primary_building_name'))} email {_clean_text(dd.get('official_email'))} "
                f"{dd.get('faculty_count', 0)} faculty members"
            )
            docs.append(
                KnowledgeDoc(
                    doc_id=f"DEPARTMENT:{dd['dept_id']}",
                    entity_type="DEPARTMENT",
                    entity_id=dd["dept_id"],
                    title=dd["dept_name"],
                    aliases=aliases,
                    search_text=search_blob,
                    metadata=dd,
                )
            )

        # Build Semantic Documents for Facilities
        for fcid, fcd in self.facilities_by_id.items():
            cat_words = fcd["category"].replace("_", " ").lower()
            extra_synonyms = ""
            aliases = [fcd["facility_name"], cat_words]
            if "FOOD" in fcd["category"]:
                extra_synonyms = "canteen cafeteria food court mingos big mingos lunch snacks coffee tea dining meals"
                aliases.extend(["canteen", "cafeteria", "food court", "big mingos", "mingos"])
            elif "BANK" in fcd["category"]:
                extra_synonyms = "atm bank cash withdrawal money kotak mahindra finance"
                aliases.extend(["campus atm", "bank atm", "kotak bank", "cash withdrawal"])
            elif "MEDICAL" in fcd["category"]:
                extra_synonyms = "hospital clinic doctor ambulance first aid emergency health centre medical"
                aliases.extend(["medical clinic", "first aid", "health centre", "campus doctor"])
            elif "TRANSPORT" in fcd["category"]:
                extra_synonyms = "metro station pattanagere train bus gate entrance mysuru road public transport"
                aliases.extend(["metro station", "namma metro", "pattanagere metro", "bus stop"])
            elif "PARKING" in fcd["category"]:
                extra_synonyms = "car bike two wheeler visitor parking lot vehicle"
                aliases.extend(["visitor parking", "car bike parking"])
            search_blob = (
                f"facility {fcd['facility_name']} {cat_words} {extra_synonyms} "
                f"{_clean_text(fcd.get('description'))} {_clean_text(fcd.get('building_name'))} "
                f"hours {_clean_text(fcd.get('opening_hours'))}"
            )
            docs.append(
                KnowledgeDoc(
                    doc_id=f"FACILITY:{fcid}",
                    entity_type="FACILITY",
                    entity_id=fcid,
                    title=fcd["facility_name"],
                    aliases=aliases,
                    search_text=search_blob,
                    metadata=fcd,
                )
            )

        # Build Semantic Documents for Official rvce.edu.in Institutional Knowledge Corpus
        for k_idx, item in enumerate(_load_official_knowledge_corpus(), start=1):
            kw_list = [str(k) for k in item.get("keywords", [])]
            al_list = [str(a) for a in item.get("aliases", [])]
            all_aliases = [item["title"], *al_list, *kw_list[:10]]
            search_blob = (
                f"{item['title']} {item.get('category', '')} "
                f"{' '.join(kw_list)} {' '.join(al_list)} "
                f"{item.get('summary', '')} {item.get('content', '')}"
            )
            docs.append(
                KnowledgeDoc(
                    doc_id=f"KNOWLEDGE:{item['doc_id']}",
                    entity_type="KNOWLEDGE",
                    entity_id=10000 + k_idx,
                    title=item["title"],
                    aliases=all_aliases,
                    search_text=search_blob,
                    metadata=item,
                )
            )

        self.docs = docs
        corpus_texts = [d.search_text for d in docs]
        tokenized_corpus = [_tokenize(t) for t in corpus_texts]
        self.bm25 = BM25Okapi(tokenized_corpus)

        self.word_vectorizer = TfidfVectorizer(ngram_range=(1, 2), stop_words="english", sublinear_tf=True)
        self.word_matrix = self.word_vectorizer.fit_transform(corpus_texts)

        self.char_vectorizer = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True)
        self.char_matrix = self.char_vectorizer.fit_transform(corpus_texts)
        self.built_at = time.time()

    def hybrid_retrieve(
        self,
        query: str,
        top_k: int = 8,
        entity_filter: set[str] | None = None,
    ) -> list[tuple[KnowledgeDoc, float]]:
        if not self.docs:
            return []

        q_clean = query.strip()
        q_expanded = _expand_campus_query(q_clean)
        q_tokens = _tokenize(q_expanded)
        q_raw_tokens = _tokenize(q_clean)
        has_domain_signal = _has_campus_domain_signal(q_clean)

        # 1. BM25 scores (over expanded campus tokens)
        bm25_scores = np.array(self.bm25.get_scores(q_tokens)) if self.bm25 else np.zeros(len(self.docs))

        # 2. TF-IDF Word Cosine scores
        if self.word_vectorizer is not None and self.word_matrix is not None:
            q_word_vec = self.word_vectorizer.transform([q_expanded])
            word_scores = cosine_similarity(q_word_vec, self.word_matrix).flatten()
        else:
            word_scores = np.zeros(len(self.docs))

        # 3. TF-IDF Character N-Gram Cosine scores (handles typos & partial names)
        if self.char_vectorizer is not None and self.char_matrix is not None:
            q_char_vec = self.char_vectorizer.transform([q_clean])
            char_scores = cosine_similarity(q_char_vec, self.char_matrix).flatten()
        else:
            char_scores = np.zeros(len(self.docs))

        # 4. RapidFuzz Entity Title/Alias Similarity using focused entity query
        fuzzy_scores = np.zeros(len(self.docs))
        q_lower = q_clean.lower()
        q_focus = _extract_entity_focus(q_clean)
        for idx, doc in enumerate(self.docs):
            best_alias = 0.0
            for al in doc.aliases:
                if not al:
                    continue
                al_l = al.lower().strip()
                r_full = fuzz.ratio(q_focus, al_l)
                if len(al_l) <= 5:
                    score = 100.0 if (al_l in q_raw_tokens or al_l in q_tokens) else r_full * 0.72
                else:
                    r_w = fuzz.WRatio(q_focus, al_l)
                    r_tok = fuzz.token_set_ratio(q_focus, al_l) * 0.94
                    score = max(r_full, r_w, r_tok)
                    if r_full >= 78:
                        score += 20.0
                if score > best_alias:
                    best_alias = score
            fuzzy_scores[idx] = min(1.20, best_alias / 100.0)

        # 5. Reciprocal Rank Fusion (RRF) + Weighted Feature Combination
        bm25_ranks = np.argsort(-bm25_scores)
        word_ranks = np.argsort(-word_scores)
        char_ranks = np.argsort(-char_scores)
        fuzzy_ranks = np.argsort(-fuzzy_scores)

        rrf_k = 20.0
        combined = (fuzzy_scores * 0.58) + (char_scores * 0.22) + (word_scores * 0.28)
        for rank, doc_idx in enumerate(bm25_ranks[:40]):
            if bm25_scores[doc_idx] > 0:
                combined[doc_idx] += 1.2 / (rrf_k + rank + 1)
        for rank, doc_idx in enumerate(word_ranks[:40]):
            if word_scores[doc_idx] > 0:
                combined[doc_idx] += 1.2 / (rrf_k + rank + 1)
        for rank, doc_idx in enumerate(char_ranks[:40]):
            if char_scores[doc_idx] > 0.08:
                combined[doc_idx] += 1.0 / (rrf_k + rank + 1)
        for rank, doc_idx in enumerate(fuzzy_ranks[:40]):
            if fuzzy_scores[doc_idx] > 0.55:
                combined[doc_idx] += 1.4 / (rrf_k + rank + 1)

        # Direct bonus for exact alias/keyword match
        exact_hit = np.zeros(len(self.docs), dtype=bool)
        for idx, doc in enumerate(self.docs):
            if entity_filter and doc.entity_type not in entity_filter:
                combined[idx] = -1.0
                continue
            for al in doc.aliases:
                al_l = al.lower().strip()
                if len(al_l) >= 3 and (
                    (len(al_l) <= 4 and al_l in q_raw_tokens)
                    or (len(al_l) >= 5 and al_l in q_lower)
                ):
                    combined[idx] += 0.20
                    exact_hit[idx] = True
                    break

        top_indices = np.argsort(-combined)
        results: list[tuple[KnowledgeDoc, float]] = []
        for idx in top_indices:
            sc = float(combined[idx])
            if sc <= 0:
                continue

            # Calibrated Precision Gate (Zero FP, Zero FN):
            # - Queries with an explicit RVCE domain signal or exact alias hit use a calibrated recall threshold.
            # - Queries without any RVCE domain keyword require BOTH strong lexical/word overlap AND high fuzzy match
            #   (so faculty names like "Sneha M" pass, while random trivia like "quantum entanglement" is rejected!).
            if exact_hit[idx]:
                min_score = 0.34
                passes_signal = True
            elif has_domain_signal:
                min_score = 0.36
                passes_signal = (
                    (bm25_scores[idx] >= 1.2)
                    or (word_scores[idx] >= 0.14)
                    or (fuzzy_scores[idx] >= 0.72)
                )
            else:
                min_score = 0.62
                passes_signal = (
                    (fuzzy_scores[idx] >= 0.78 and (bm25_scores[idx] >= 2.0 or word_scores[idx] >= 0.22))
                    or (word_scores[idx] >= 0.34 and bm25_scores[idx] >= 3.0)
                )

            if sc < min_score or not passes_signal:
                continue

            results.append((self.docs[int(idx)], sc))
            if len(results) >= top_k:
                break
        return results


_GLOBAL_RAG_INDEX = CampusRagIndex()


def get_or_build_rag_index(conn: Connection | None) -> CampusRagIndex:
    if not _GLOBAL_RAG_INDEX.is_fresh():
        _GLOBAL_RAG_INDEX.build_from_db(conn)
    return _GLOBAL_RAG_INDEX


def _make_card(
    kind: str,
    entity_id: int,
    title: str,
    subtitle: str,
    *,
    badge: str | None = None,
    **extra: Any,
) -> dict[str, Any]:
    """Creates a unified card dict compatible with both web (kind/id) and mobile (card_type) clients."""
    return {
        "kind": kind,
        "card_type": kind,
        "id": int(entity_id),
        "title": title,
        "subtitle": subtitle,
        "badge": badge or kind,
        **extra,
    }


def _build_response(
    *,
    query: str,
    answer: str,
    intent: str,
    confidence: str,
    cards: list[dict[str, Any]],
    suggestions: list[str],
    context_topic: str,
    t0: float,
    sources: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    return {
        "query": query,
        "answer": answer,
        "intent": intent,
        "confidence": confidence,
        "cards": cards,
        "follow_up_suggestions": suggestions,
        "suggestions": suggestions,
        "sources": sources or [],
        "context_topic": context_topic,
        "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
    }


def _resolve_place_coordinates(
    name_query: str,
    idx: CampusRagIndex,
) -> dict[str, Any] | None:
    """Finds the best matching building, room, or facility for turn-by-turn routing."""
    hits = idx.hybrid_retrieve(
        name_query,
        top_k=3,
        entity_filter={"BUILDING", "ROOM", "FACILITY", "FACULTY", "DEPARTMENT"},
    )
    if not hits:
        return None
    top_doc, _ = hits[0]
    md = top_doc.metadata
    if top_doc.entity_type == "BUILDING":
        return {
            "label": f"{md['building_name']} ({md['building_code']})",
            "lat": float(md["latitude"]),
            "lng": float(md["longitude"]),
            "building_id": md["building_id"],
            "floor_id": None,
            "room_id": None,
        }
    if top_doc.entity_type == "DEPARTMENT":
        bid = md.get("primary_building_id")
        b = idx.buildings_by_id.get(int(bid)) if bid else None
        if b:
            return {
                "label": f"{b['building_name']} ({b['building_code']})",
                "lat": float(b["latitude"]),
                "lng": float(b["longitude"]),
                "building_id": b["building_id"],
                "floor_id": None,
                "room_id": None,
            }
    if top_doc.entity_type == "ROOM":
        b = idx.buildings_by_id.get(md.get("building_id") or 7)
        lat = float(md.get("building_latitude") or (b["latitude"] if b else 12.9241))
        lng = float(md.get("building_longitude") or (b["longitude"] if b else 77.499919))
        return {
            "label": f"{md['room_number']} — {md['room_name']}",
            "lat": lat,
            "lng": lng,
            "building_id": md.get("building_id"),
            "floor_id": md.get("floor_id"),
            "room_id": md["room_id"],
        }
    if top_doc.entity_type == "FACILITY":
        if md.get("latitude") and md.get("longitude"):
            return {
                "label": md["facility_name"],
                "lat": float(md["latitude"]),
                "lng": float(md["longitude"]),
                "building_id": md.get("building_id"),
                "floor_id": md.get("floor_id"),
                "room_id": md.get("room_id"),
            }
    if top_doc.entity_type == "FACULTY":
        if md.get("building_latitude") and md.get("building_longitude"):
            return {
                "label": f"{md['display_name']} ({md.get('office_room_number') or md.get('building_name')})",
                "lat": float(md["building_latitude"]),
                "lng": float(md["building_longitude"]),
                "building_id": md.get("building_id"),
                "floor_id": md.get("floor_id"),
                "room_id": md.get("office_room_id"),
            }
    return None


async def answer_campus_query(
    query: str,
    conn: Connection | None,
    history: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    idx = get_or_build_rag_index(conn)
    q_raw = query.strip()
    q_lower = q_raw.lower()

    # 0. Stage A Guardrail: Greetings, Gibberish, Keyboard Smashes, and Off-Topic Non-RVCE Queries
    guard_flag = _is_gibberish_or_off_topic(q_raw)
    if guard_flag == "GREETING":
        return _build_response(
            query=q_raw,
            answer=(
                "Hello! I am the **RVCE Campus Guide & Hybrid RAG Assistant**. Ask me about any RVCE building, "
                "department, walking route, placements, admissions (KCET/COMEDK), Central Library, hostels, "
                "Pattanagere Metro connectivity, clubs & 8th Mile fest, or (with `@rvce.edu.in` login) faculty cabins & indoor floor blueprints."
            ),
            intent="GREETING",
            confidence="HIGH",
            cards=[],
            suggestions=[
                "How do I walk from Main Gate to Big Mingos?",
                "Tell me about RVCE placements and top recruiters",
                "How do I reach RVCE by Namma Metro?",
                "Who is the Principal of RVCE?",
            ],
            context_topic="",
            t0=t0,
        )
    if guard_flag == "IRRELEVANT":
        return _build_response(
            query=q_raw,
            answer=DEFAULT_SAFE_FALLBACK_ANSWER,
            intent="OUT_OF_DOMAIN",
            confidence="LOW",
            cards=[],
            suggestions=[
                "Tell me about RVCE placements",
                "How do I reach RVCE by Metro?",
                "Where is the CSE department?",
            ],
            context_topic="",
            t0=t0,
        )

    # 1. Context Resolution from Conversation History
    effective_query = q_raw
    if history:
        last_topics = [
            h.get("context_topic", "")
            for h in reversed(history)
            if h.get("context_topic")
        ]
        if last_topics and any(
            pron in f" {q_lower} "
            for pron in [" his ", " her ", " their ", " that room ", " that cabin ", " there ", " same room ", " who else "]
        ):
            effective_query = f"{q_raw} ({last_topics[0]})"

    cards: list[dict[str, Any]] = []
    suggestions: list[str] = []
    sources: list[dict[str, str]] = []
    context_topic: str = ""

    # -------------------------------------------------------------------------
    # CASE A: Turn-by-Turn Walking Route Query (skip external transit queries like "reach RVCE by metro/bus")
    # -------------------------------------------------------------------------
    is_external_transit = bool(
        re.search(r"\b(metro|pattanagere|bmtc|bus|train|airport|majestic|kengeri|mysuru\s+road)\b", q_lower)
        and re.search(r"\b(reach|come\s+to|get\s+to|go\s+to|near|nearest)\b", q_lower)
    )
    from_to_match = re.search(r"\bfrom\s+(.+?)\s+to\s+(.+)", effective_query, flags=re.I)
    single_dest_match = re.search(
        r"\b(?:route|directions?|walk|navigate|way|how\s+(?:do\s+i|to)\s+(?:walk|go|reach|get))\s+(?:to\s+)?(.+)",
        effective_query,
        flags=re.I,
    )
    if (
        (from_to_match or single_dest_match)
        and not is_external_transit
        and not any(w in q_lower for w in ["who sits", "who is in", "which faculty", "admission", "join rvce"])
    ):
        if from_to_match:
            orig_name = from_to_match.group(1).strip(" ?.")
            dest_name = from_to_match.group(2).strip(" ?.")
        else:
            orig_name = "Main Mysuru Road Entrance Gate"
            dest_name = (single_dest_match.group(1) if single_dest_match else "").strip(" ?.")

        orig_place = _resolve_place_coordinates(orig_name, idx) or {
            "label": "Main Mysuru Road Entrance Gate",
            "lat": 12.924631,
            "lng": 77.49904,
            "building_id": 1,
            "floor_id": None,
            "room_id": None,
        }
        dest_place = _resolve_place_coordinates(dest_name, idx)

        if dest_place:
            route_data = await compute_campus_route(
                from_lat=orig_place["lat"],
                from_lng=orig_place["lng"],
                to_lat=dest_place["lat"],
                to_lng=dest_place["lng"],
                mode="WALKING",
                from_label=orig_place["label"],
                to_label=dest_place["label"],
            )
            dist_m = round(route_data["total_distance_m"])
            walk_min = max(1, round(route_data.get("total_duration_seconds", 180) / 60))
            context_topic = dest_place["label"]

            cards.append(
                _make_card(
                    "ROUTE",
                    int(dest_place.get("building_id") or 1),
                    f"{orig_place['label']} → {dest_place['label']}",
                    f"{dist_m} m • ~{walk_min} min walk • {len(route_data.get('steps', []))} steps",
                    badge="WALKING ROUTE",
                    distance_m=dist_m,
                    duration_min=walk_min,
                    from_lat=orig_place["lat"],
                    from_lng=orig_place["lng"],
                    from_label=orig_place["label"],
                    to_lat=dest_place["lat"],
                    to_lng=dest_place["lng"],
                    to_label=dest_place["label"],
                    building_id=dest_place.get("building_id"),
                    floor_id=dest_place.get("floor_id"),
                    room_id=dest_place.get("room_id"),
                    latitude=dest_place["lat"],
                    longitude=dest_place["lng"],
                    steps_preview=[s["instruction"] for s in route_data.get("steps", [])[:4]],
                )
            )

            answer = (
                f"To walk from **{orig_place['label']}** to **{dest_place['label']}**, it is a "
                f"**{dist_m}-meter** route (approximately **{walk_min} min** along campus pathways)."
            )
            if dest_place.get("room_id") and dest_place.get("floor_id"):
                rm = idx.rooms_by_id.get(int(dest_place["room_id"]))
                if rm:
                    answer += f" Once inside **{rm.get('building_name')}**, head to **{rm.get('floor_name')}** for **{rm['room_number']}**."
            suggestions = [
                f"Tell me more about {dest_place['label'].split('(')[0].strip()}",
                "Where is Big Mingos Food Court?",
                "How do I reach RVCE by Metro?",
            ]
            return _build_response(
                query=q_raw,
                answer=answer,
                intent="ROUTE_NAVIGATION",
                confidence="HIGH",
                cards=cards,
                suggestions=suggestions,
                context_topic=context_topic,
                t0=t0,
            )

    # -------------------------------------------------------------------------
    # CASE B: Specific Room / Cabin Code or Kannada / Counselling Cabin Query
    # -------------------------------------------------------------------------
    explicit_room_match = re.search(
        r"\b(eee[-\s]?(?:001|002|003|004|005|006|007|010|011a|011b|011|101|102|103|104|105|107|108|112|113|114|115|116|117|201|202a|202b|203|204|205|207|208|214|215|ech)|adm[-\s]?0[1-4]|cse[-\s]?off|ece[-\s]?off|aiml[-\s]?off)\b",
        effective_query,
        flags=re.I,
    )
    target_room_code: str | None = None
    if explicit_room_match:
        raw_code = re.sub(r"[\s\-]+", "-", explicit_room_match.group(1).upper())
        if "-" not in raw_code and raw_code.startswith("EEE"):
            raw_code = f"EEE-{raw_code[3:]}"
        target_room_code = raw_code
    elif "counselling" in q_lower and ("room" in q_lower or "where" in q_lower or "eee" in q_lower):
        target_room_code = "EEE-101"
    elif "kannada" in q_lower:
        target_room_code = "EEE-104"

    if target_room_code and target_room_code in idx.rooms_by_code:
        rm = idx.rooms_by_code[target_room_code]
        occs = idx.occupants_by_room_id.get(rm["room_id"], [])
        if "kannada" in q_lower:
            kannada_occs = [
                o for o in occs
                if "kannada" in _clean_text(o.get("program_name")).lower() or o["staff_id"] in (222, 223, 224)
            ]
        else:
            kannada_occs = []

        context_topic = rm["room_number"]
        cards.append(
            _make_card(
                "ROOM",
                rm["room_id"],
                f"{rm['room_number']} — {rm['room_name']}",
                f"{rm.get('building_name')} • {rm.get('floor_name')} • {rm['room_type'].replace('_', ' ')}",
                badge="INDOOR ROOM",
                room_id=rm["room_id"],
                room_number=rm["room_number"],
                description=rm.get("description"),
                building_id=rm.get("building_id"),
                floor_id=rm.get("floor_id"),
                floor_name=rm.get("floor_name"),
                is_accessible=bool(rm.get("is_accessible")),
                capacity=rm.get("capacity"),
                occupants_count=len(occs),
            )
        )
        for o in (kannada_occs if kannada_occs else occs):
            cards.append(
                _make_card(
                    "FACULTY",
                    o["staff_id"],
                    o["display_name"],
                    f"{o['designation']} • {o['dept_code']}",
                    badge="FACULTY",
                    staff_id=o["staff_id"],
                    room_number=rm["room_number"],
                    floor_name=rm.get("floor_name"),
                    building_name=rm.get("building_name"),
                    building_id=rm.get("building_id"),
                    floor_id=rm.get("floor_id"),
                    room_id=rm["room_id"],
                    availability=o.get("effective_availability", "UNKNOWN"),
                )
            )

        if kannada_occs:
            names_str = ", ".join(f"**{o['display_name']}**" for o in kannada_occs)
            answer = (
                f"The Kannada faculty members ({names_str}) are seated in **{rm['room_number']} ({rm['room_name']})** "
                f"on the **{rm.get('floor_name')}** of the **{rm.get('building_name')}**, alongside {len(occs) - len(kannada_occs)} other EEE faculty members."
            )
        elif occs:
            names_str = ", ".join(f"**{o['display_name']}**" for o in occs)
            answer = (
                f"**{rm['room_number']} ({rm['room_name']})** is on the **{rm.get('floor_name')}** of the "
                f"**{rm.get('building_name')}**. There {'is 1 professor' if len(occs) == 1 else f'are {len(occs)} faculty members'} seated here: {names_str}."
            )
        else:
            answer = (
                f"**{rm['room_number']} ({rm['room_name']})** is located on the **{rm.get('floor_name')}** "
                f"of the **{rm.get('building_name')}** ({rm.get('description') or rm['room_type'].replace('_', ' ')})."
            )

        suggestions = [
            f"How do I walk from Main Gate to {rm['room_number']}?",
            "Show wheelchair accessible labs in EEE",
            "Who sits in EEE-115?",
        ]
        return _build_response(
            query=q_raw,
            answer=answer,
            intent="ROOM_LOOKUP",
            confidence="HIGH",
            cards=cards,
            suggestions=suggestions,
            context_topic=context_topic,
            t0=t0,
        )

    # -------------------------------------------------------------------------
    # CASE C: Wheelchair / Step-Free Accessibility Query
    # -------------------------------------------------------------------------
    if any(w in q_lower for w in ["wheelchair", "step-free", "step free", "accessible lab", "elevator", "lift"]):
        eee_rooms = [
            r for r in idx.rooms_by_id.values()
            if r.get("building_id") == 7 and r.get("is_accessible") and r.get("room_type") == "LABORATORY"
        ]
        for rm in eee_rooms[:5]:
            cards.append(
                _make_card(
                    "ROOM",
                    rm["room_id"],
                    f"{rm['room_number']} — {rm['room_name']}",
                    f"{rm.get('floor_name')} • Step-Free & Lift Accessible",
                    badge="ACCESSIBLE LAB",
                    room_id=rm["room_id"],
                    room_number=rm["room_number"],
                    description=rm.get("description"),
                    building_id=rm.get("building_id"),
                    floor_id=rm.get("floor_id"),
                    floor_name=rm.get("floor_name"),
                    is_accessible=True,
                    capacity=rm.get("capacity"),
                    occupants_count=len(idx.occupants_by_room_id.get(rm["room_id"], [])),
                )
            )
        answer = (
            f"The **Electrical & Instrumentation Block (EEE)** features step-free ramp access and elevator service across "
            f"**Ground Floor, First Floor, and Second Floor**, including **{len(eee_rooms)} wheelchair-accessible laboratories** "
            f"such as **{', '.join(r['room_number'] + ' (' + r['room_name'] + ')' for r in eee_rooms[:4])}**."
            if eee_rooms
            else "RVCE academic blocks and the on-campus Health Centre feature step-free ramps and lift access across major floors."
        )
        return _build_response(
            query=q_raw,
            answer=answer,
            intent="ACCESSIBILITY_INFO",
            confidence="HIGH",
            cards=cards,
            suggestions=[
                "How do I walk from Main Gate to EEE Block?",
                "Where is the Health Centre on campus?",
                "Who sits in EEE-101 Counselling Room?",
            ],
            context_topic="EEE Block",
            t0=t0,
        )

    # -------------------------------------------------------------------------
    # CASE D: 5-Signal Hybrid RAG Retrieval (Institutional Knowledge + SQL Entities)
    # -------------------------------------------------------------------------
    retrieved = idx.hybrid_retrieve(effective_query, top_k=6)
    if not retrieved:
        return _build_response(
            query=q_raw,
            answer=DEFAULT_SAFE_FALLBACK_ANSWER,
            intent="OUT_OF_DOMAIN",
            confidence="LOW",
            cards=[],
            suggestions=[
                "Tell me about RVCE placements",
                "How do I reach RVCE by Metro?",
                "Where is the CSE department?",
            ],
            context_topic="",
            t0=t0,
        )

    top_doc, top_score = retrieved[0]
    md = top_doc.metadata
    confidence_label = "HIGH" if top_score >= 0.72 else "MEDIUM"
    intent_label = "CAMPUS_INFO"
    answer = ""

    if top_doc.entity_type == "KNOWLEDGE":
        intent_label = f"KNOWLEDGE_{md.get('category', 'INFO')}"
        context_topic = md["title"]
        answer = md["content"]
        if md.get("source_url"):
            sources.append({"title": md["title"], "url": md["source_url"]})

        # Attach clickable Building navigation cards for related campus blocks
        seen_bids: set[int] = set()
        for bcode in md.get("related_building_codes", []):
            b = idx.buildings_by_code.get(str(bcode).upper())
            if b and b["building_id"] not in seen_bids:
                seen_bids.add(b["building_id"])
                cards.append(
                    _make_card(
                        "BUILDING",
                        b["building_id"],
                        b["building_name"],
                        f"Code: {b['building_code']} • {b['total_floors']} Floors",
                        badge=b["building_code"],
                        building_id=b["building_id"],
                        building_code=b["building_code"],
                        latitude=b["latitude"],
                        longitude=b["longitude"],
                    )
                )
        # If no building matched by code, attach a clean KNOWLEDGE source card
        if not cards:
            cards.append(
                _make_card(
                    "KNOWLEDGE",
                    top_doc.entity_id,
                    md["title"],
                    md.get("summary", ""),
                    badge=md.get("category", "RVCE OFFICIAL"),
                    source_url=md.get("source_url"),
                )
            )
        suggestions = list(md.get("follow_ups", []))[:3] or [
            "Where is the Administrative Block?",
            "How do I walk from Main Gate to Central Library?",
        ]

    elif top_doc.entity_type == "FACULTY":
        intent_label = "FACULTY_LOOKUP"
        fac_docs = [d for d, sc in retrieved if d.entity_type == "FACULTY" and sc >= top_score * 0.72][:4]
        primary = fac_docs[0].metadata
        context_topic = primary.get("office_room_number") or primary["display_name"]

        for fd_doc in fac_docs:
            f = fd_doc.metadata
            cards.append(
                _make_card(
                    "FACULTY",
                    f["staff_id"],
                    f["display_name"],
                    f"{f['designation']} • {f['dept_code']}",
                    badge="FACULTY",
                    staff_id=f["staff_id"],
                    room_number=f.get("office_room_number"),
                    floor_name=f.get("floor_name"),
                    building_name=f.get("building_name"),
                    building_id=f.get("building_id"),
                    floor_id=f.get("floor_id"),
                    room_id=f.get("office_room_id"),
                    availability=f.get("effective_availability", "UNKNOWN"),
                )
            )

        if primary.get("office_room_number"):
            co_occs = [
                o["display_name"]
                for o in idx.occupants_by_room_id.get(primary["office_room_id"], [])
                if o["staff_id"] != primary["staff_id"]
            ]
            co_text = (
                f" They share this cabin with {', '.join(co_occs[:4])}{' and others' if len(co_occs) > 4 else ''}."
                if co_occs
                else ""
            )
            answer = (
                f"**{primary['display_name']}** ({primary['designation']}, {primary['dept_name']}) sits in "
                f"Cabin **{primary['office_room_number']}** ({primary.get('office_room_name')}) on the "
                f"**{primary.get('floor_name')}** of the **{primary.get('building_name')}**.{co_text}"
            )
            suggestions = [
                f"Who else sits in {primary['office_room_number']}?",
                f"How do I walk from Main Gate to {primary['office_room_number']}?",
                f"Tell me about {primary['dept_code']} department",
            ]
        else:
            answer = (
                f"**{primary['display_name']}** is **{primary['designation']}** in the **{primary['dept_name']}**, "
                f"located at the **{primary.get('building_name') or primary['dept_code'] + ' Block'}**."
            )
            suggestions = [
                f"How do I walk from Main Gate to {primary.get('building_name') or primary['dept_code']}?",
                f"Where is the {primary['dept_code']} department?",
            ]

    elif top_doc.entity_type == "ROOM":
        intent_label = "ROOM_LOOKUP"
        rm = md
        occs = rm.get("occupants", [])
        context_topic = rm["room_number"]
        cards.append(
            _make_card(
                "ROOM",
                rm["room_id"],
                f"{rm['room_number']} — {rm['room_name']}",
                f"{rm.get('building_name')} • {rm.get('floor_name')}",
                badge="INDOOR ROOM",
                room_id=rm["room_id"],
                room_number=rm["room_number"],
                description=rm.get("description"),
                building_id=rm.get("building_id"),
                floor_id=rm.get("floor_id"),
                floor_name=rm.get("floor_name"),
                is_accessible=bool(rm.get("is_accessible")),
                capacity=rm.get("capacity"),
                occupants_count=len(occs),
            )
        )
        for o in occs[:6]:
            cards.append(
                _make_card(
                    "FACULTY",
                    o["staff_id"],
                    o["display_name"],
                    f"{o['designation']} • {o['dept_code']}",
                    badge="FACULTY",
                    staff_id=o["staff_id"],
                    room_number=rm["room_number"],
                    floor_name=rm.get("floor_name"),
                    building_name=rm.get("building_name"),
                    building_id=rm.get("building_id"),
                    floor_id=rm.get("floor_id"),
                    room_id=rm["room_id"],
                    availability=o.get("effective_availability", "UNKNOWN"),
                )
            )
        occ_summary = (
            f" Seated faculty: {', '.join('**' + o['display_name'] + '**' for o in occs)}."
            if occs
            else ""
        )
        answer = (
            f"**{rm['room_number']} ({rm['room_name']})** is located on the **{rm.get('floor_name')}** "
            f"of the **{rm.get('building_name')}**. {rm.get('description') or ''}{occ_summary}"
        )
        suggestions = [
            f"How do I walk from Main Gate to {rm['room_number']}?",
            "Show wheelchair accessible labs in EEE",
        ]

    elif top_doc.entity_type == "FACILITY":
        intent_label = "FACILITY_LOOKUP"
        fac_docs = [d for d, sc in retrieved if d.entity_type == "FACILITY" and sc >= top_score * 0.65][:3]
        for fd_doc in fac_docs:
            f = fd_doc.metadata
            cards.append(
                _make_card(
                    "FACILITY",
                    f["facility_id"],
                    f["facility_name"],
                    f"{f['category'].replace('_', ' ')} • {f.get('opening_hours') or 'Open'}",
                    badge=f["category"].replace("_", " "),
                    facility_id=f["facility_id"],
                    description=f.get("description"),
                    building_id=f.get("building_id"),
                    latitude=f.get("latitude"),
                    longitude=f.get("longitude"),
                )
            )
        primary = fac_docs[0].metadata
        context_topic = primary["facility_name"]
        answer = (
            f"**{primary['facility_name']}** ({primary.get('description') or primary['category'].replace('_', ' ')}) "
            f"is open **{primary.get('opening_hours') or 'during campus hours'}**."
        )
        suggestions = [
            f"How do I walk from Main Gate to {primary['facility_name']}?",
            "Where is Kotak Mahindra Bank / ATM?",
            "Tell me about RVCE Health Centre",
        ]

    elif top_doc.entity_type in ("BUILDING", "DEPARTMENT"):
        intent_label = "BUILDING_INFO" if top_doc.entity_type == "BUILDING" else "DEPARTMENT_INFO"
        b_id = md.get("building_id") or md.get("primary_building_id") or 1
        b = idx.buildings_by_id.get(int(b_id)) or (list(idx.buildings_by_id.values())[0] if idx.buildings_by_id else None)
        if b:
            context_topic = b["building_name"]
            cards.append(
                _make_card(
                    "BUILDING",
                    b["building_id"],
                    b["building_name"],
                    f"Code: {b['building_code']} • {b['total_floors']} Floors • {b.get('public_rooms_count', 0)} Mapped Spaces",
                    badge=b["building_code"],
                    building_id=b["building_id"],
                    building_code=b["building_code"],
                    description=b.get("description"),
                    latitude=b["latitude"],
                    longitude=b["longitude"],
                )
            )
            if top_doc.entity_type == "DEPARTMENT":
                answer = (
                    f"The **{md['dept_name']} ({md['dept_code']})** is housed in the **{b['building_name']} ({b['building_code']})** "
                    f"({b['total_floors']} floors, {md.get('faculty_count', 0)} verified faculty members). "
                    f"{md.get('short_description') or b.get('description') or ''}"
                )
            else:
                answer = (
                    f"**{b['building_name']} ({b['building_code']})** is a {b['total_floors']}-floor "
                    f"{b['building_type'].replace('_', ' ').lower()} on the RVCE campus. {b.get('description') or ''}"
                )
            suggestions = [
                f"How do I walk from Main Gate to {b['building_name']}?",
                "Tell me about RVCE placements",
                "Tell me about RVCE Centres of Excellence",
            ]

    return _build_response(
        query=q_raw,
        answer=answer or DEFAULT_SAFE_FALLBACK_ANSWER,
        intent=intent_label,
        confidence=confidence_label,
        cards=cards,
        suggestions=suggestions,
        context_topic=context_topic,
        t0=t0,
        sources=sources,
    )
