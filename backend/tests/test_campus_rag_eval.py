from __future__ import annotations

import asyncio

from backend.app.services.campus_rag import (
    DEFAULT_SAFE_FALLBACK_ANSWER,
    _GLOBAL_RAG_INDEX,
    answer_campus_query,
)


TRUE_POSITIVE_CASES = [
    ("Where is the Principal's office?", "Subramanya"),
    ("Tell me about dr subramania", "Subramanya"),
    ("How do I reach RVCE by Namma Metro?", "Pattanagere"),
    ("Nearest metro station to RVCE", "Pattanagere"),
    ("Where are RVCE boys and girls hostels?", "Cauvery"),
    ("Where is the Central Library at RVCE?", "Library"),
    ("What student clubs and Ashwa Racing teams are at RVCE?", "Ashwa"),
    ("Where is 8th Mile fest held?", "8th Mile"),
    ("Where are the sports grounds and gym on campus?", "Gymnasium"),
    ("Where is the Health Centre and ambulance on campus?", "Health Centre"),
    ("Where can I eat at Big Mingos or find Kotak ATM?", "Kotak"),
    ("Where are the Centres of Excellence labs at RVCE?", "Excellence"),
    ("What is RVCE campus address, phone number and timings?", "560 059"),
    ("How does @rvce.edu.in sign-in and campus Wi-Fi work?", "rvce.edu.in"),
    ("Tell me about the RVCE campus layout", "1963"),
]

# Includes placements, fees, admissions, attendance, exams, scholarships + off-topic/gibberish
TRUE_NEGATIVE_CASES = [
    "Tell me about RVCE placements and average package",
    "What are the top recruiters at RVCE?",
    "How do I get admission to RVCE via KCET or COMEDK?",
    "What is the fee structure at RVCE?",
    "What is the 85% attendance rule and NSAR at RVCE?",
    "Explain CIE and SEE exam rules at RVCE",
    "What scholarships are available at RVCE?",
    "asdfghjkl",
    "qwertyuiop",
    "how to make chicken biryani",
    "who won IPL 2025",
    "write python code for fibonacci",
    "what is the capital of France",
    "tell me a funny joke",
    "weather in Tokyo tomorrow",
    "bitcoin price today",
    "what is 2 + 2",
    "who is Elon Musk",
    "explain quantum entanglement in black holes",
    "tell me about BMSCE campus",
]


def test_rag_zero_false_negatives_and_zero_false_positives():
    _GLOBAL_RAG_INDEX.built_at = 0.0

    # 1. Verify 100% True Positive Recall (0 False Negatives)
    fn_failures: list[str] = []
    for query, expected_substr in TRUE_POSITIVE_CASES:
        res = asyncio.run(answer_campus_query(query, conn=None))
        if res["intent"] == "OUT_OF_DOMAIN" or res["answer"] == DEFAULT_SAFE_FALLBACK_ANSWER:
            fn_failures.append(f"FN (fallback): {query!r}")
        elif expected_substr.lower() not in res["answer"].lower():
            fn_failures.append(
                f"FN (wrong doc): {query!r} expected {expected_substr!r}, got intent={res['intent']} answer={res['answer'][:120]!r}"
            )
        assert isinstance(res["follow_up_suggestions"], list)
        assert isinstance(res["suggestions"], list)
        assert res["confidence"] in ("HIGH", "MEDIUM")
        assert len(res["cards"]) >= 1
        for card in res["cards"]:
            assert "kind" in card and "card_type" in card and "id" in card

    assert not fn_failures, "False Negatives detected:\n" + "\n".join(fn_failures)

    # 2. Verify 100% True Negative Precision (0 False Positives)
    fp_failures: list[str] = []
    for query in TRUE_NEGATIVE_CASES:
        res = asyncio.run(answer_campus_query(query, conn=None))
        if res["intent"] != "OUT_OF_DOMAIN" or len(res["cards"]) != 0:
            fp_failures.append(
                f"FP (leaked): {query!r} -> intent={res['intent']} cards={len(res['cards'])} answer={res['answer'][:100]!r}"
            )

    assert not fp_failures, "False Positives detected:\n" + "\n".join(fp_failures)


def test_rag_greeting():
    res = asyncio.run(answer_campus_query("Hello!", conn=None))
    assert res["intent"] == "GREETING"
    assert res["cards"] == []
    assert len(res["follow_up_suggestions"]) >= 3
