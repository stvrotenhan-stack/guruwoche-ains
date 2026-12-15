"""
Strikte Datenstruktur (Schema) für eine interaktive GuRu-Woche.
Jede wöchentliche JSON-Datei unter `web/data/weeks/YYYY-MM-DD.json` wird gegen dieses
Pydantic-Schema validiert, bevor sie in der Web-App erscheint.
"""

from typing import List, Literal, Optional
from pydantic import BaseModel, Field


AccessStatus = Literal["fulltext", "abstract_only", "ticker", "blocked"]
SpecialtyTag = Literal[
    "Schockraum",
    "Intensivstation",
    "Pädiatrie",
    "Kardiologie",
    "Trauma",
    "Atemweg & Beatmung",
    "Neurologie & Infektiologie",
    "Präklinik",
    "Psychosozial & Team",
    "Didaktik & Fortbildung",
]


class SourceAudit(BaseModel):
    """Transparente Quellen-Ampel: Zeigt ehrlich an, wie tief die Quelle erschlossen wurde."""

    status: AccessStatus = Field(
        ...,
        description="fulltext (grün), abstract_only (gelb), ticker (blau), blocked (rot)",
    )
    status_label: str = Field(..., description="Kurzer sichtbarer Text für die Ampel-Badge")
    source_type: str = Field(
        ...,
        description="z. B. Open-Access-Review, Registerstudie, AWMF-S2k-Leitlinie, FOAMed-Blog, Podcast, Umfrage",
    )
    authors: str = Field("", description="Erstautor/Autoren oder Fachgesellschaft")
    journal_or_platform: str = Field(..., description="Journal, Blog, Fachgesellschaft")
    published_date: str = Field("", description="Erscheinungsdatum der Primärquelle")
    doi: Optional[str] = None
    url: str = Field(..., description="Direktlink zur Primärquelle")
    secondary_url: Optional[str] = Field(
        None, description="Optionaler Direktlink z. B. zur AWMF-PDF oder Begleit-Zusammenfassung"
    )
    audit_note: str = Field(
        ...,
        description="Kurzer Hinweis, was exakt ausgelesen wurde (Anti-Halluzinations-Transparenz)",
    )


class CaseOption(BaseModel):
    """Eine wählbare klinische Handlungsoption in der Mini-Fallsimulation."""

    id: str
    label: str = Field(..., description="Konkrete klinische Handlung")
    is_correct: bool
    feedback: str = Field(
        ..., description="Direkte evidenzbasierte Erklärung, warum diese Option richtig oder riskant ist"
    )


class ClinicalCase(BaseModel):
    """Interaktive Mini-Fallsimulation ('Was tust du jetzt?') vor der Theorie."""

    setting: str = Field(..., description="z. B. Schockraum · Pädiatrie oder Intensivstation · Nachtdienst")
    scenario: str = Field(..., description="Realistisches 2-3-Satz-Fallbeispiel aus dem Artikel")
    question: str = Field(..., description="Zentrale klinische Entscheidungsfrage")
    options: List[CaseOption] = Field(..., min_length=2, max_length=4)


class DogmaFlip(BaseModel):
    """Interaktive Wendekarte: Tradierte Praxis (Alt) vs. Neue Evidenz (Neu)."""

    title: str = Field(..., description="Kurze Überschrift des Paradigmenwechsels")
    old_dogma: str = Field(..., description="Bisherige Lehrmeinung / verbreitete Gewohnheit")
    new_evidence: str = Field(..., description="Neue evidenzbasierte Erkenntnis aus der Quelle")
    evidence_detail: str = Field(..., description="Konkrete Zahlen, p-Werte oder Pathophysiologie")


class SelectorOption(BaseModel):
    """Ein auswählbarer Zustand in einem interaktiven Praxis-Wähler (z. B. Alter -> MAP oder Szenario -> Adenosin)."""

    id: str
    label: str
    badge: str = Field(..., description="Hervorgehobener Zielwert, z. B. '50–85 mmHg' oder '3 mg i.v.'")
    sublabel: Optional[str] = None
    explanation: str
    caution: Optional[str] = None


class ChecklistStep(BaseModel):
    """Ein abhakbarer Schritt in einer interaktiven Notfall-Checkliste."""

    id: str
    title: str
    detail: str
    critical: bool = False


class DosingCard(BaseModel):
    """Strukturierte Medikamenten- oder Parameter-Karte."""

    name: str
    dose: str
    indication: str
    mechanism_or_note: str
    cave: Optional[str] = None


class InteractiveTool(BaseModel):
    """Optionales interaktives Praxis-Werkzeug direkt im Thema."""

    kind: Literal["selector", "checklist", "dosing_cards"]
    title: str
    subtitle: str
    selector_options: List[SelectorOption] = Field(default_factory=list)
    checklist_steps: List[ChecklistStep] = Field(default_factory=list)
    dosing_cards: List[DosingCard] = Field(default_factory=list)


class RolePerspectives(BaseModel):
    """Praxis-Konsequenzen getrennt nach klinischen Rollen im Team."""

    physician: List[str] = Field(
        default_factory=list, description="Ärztliche Entscheidung, Diagnostik & Therapie"
    )
    nursing: List[str] = Field(
        default_factory=list, description="Pflege, Vorbereitung, Monitoring & Team-Organisation"
    )


class Flashcard(BaseModel):
    """High-Yield Lernkarte für den persönlichen Kitteltaschen-Stapel (Spaced Repetition)."""

    id: str
    front: str = Field(..., description="Kurze, präzise klinische Frage")
    back: str = Field(..., description="Kompakte, merkfähige Antwort mit Zahlen/Dosierung")
    tag: str


class TopicItem(BaseModel):
    """Ein vollständig aufbereitetes Thema innerhalb einer GuRu-Woche."""

    id: str
    order: int
    kind: Literal["deep_dive", "ticker"] = "deep_dive"
    title: str
    subtitle: str
    estimated_minutes: int = Field(2, ge=1, le=15)
    specialties: List[SpecialtyTag] = Field(..., min_length=1)
    why_curated: str = Field(..., description="Warum hat Notfallguru dieses Thema diese Woche gewählt?")
    core_summary: str = Field(..., description="Verständliche, präzise Gesamtzusammenfassung")
    key_numbers: List[str] = Field(
        default_factory=list, description="Harte Zahlen, Studiengrößen, p-Werte, Dosierungen"
    )
    red_flags: List[str] = Field(default_factory=list, description="Kritische Fallen & Kontraindikationen")
    source: SourceAudit
    clinical_case: Optional[ClinicalCase] = None
    dogma_flips: List[DogmaFlip] = Field(default_factory=list)
    interactive_tool: Optional[InteractiveTool] = None
    perspectives: Optional[RolePerspectives] = None
    flashcards: List[Flashcard] = Field(default_factory=list)


class WeekEdition(BaseModel):
    """Das vollständige Wochenpaket einer GuRu-Woche für die Web-App."""

    week_id: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$", description="ISO-Datum, z. B. 2026-10-11")
    display_date: str = Field(..., description="Lesbares Datum, z. B. 11. Oktober 2026")
    title: str = Field(..., description="z. B. GuruWoche vom 11.10.2026")
    guruwoche_url: str
    generated_at: str
    executive_brief: str = Field(..., description="2–3 Sätze Wochen-Überblick für die Startseite")
    audio_url: Optional[str] = Field(None, description="Reserviert für Phase 2 (Podcast-Integration)")
    topics: List[TopicItem] = Field(..., min_length=1)


class WeekIndexEntry(BaseModel):
    """Kurz-Metadaten für die Archiv-Übersicht (`web/data/weeks/index.json`)."""

    week_id: str
    display_date: str
    title: str
    executive_brief: str
    deep_dive_count: int
    ticker_count: int
    total_minutes: int
    specialties: List[str]
    file: str
