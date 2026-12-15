# Project Veda — Proactive Adaptive AI Tutor

**[Launch Live App — Project Veda](https://project-veda-taupe.vercel.app/)**

**Project Veda** is a proactive, RAG-powered AI study assistant that converts course documents, lecture notes, and pasted screenshots into structured mastery through grounded Q&A, spaced repetition, and adaptive quizzes.

---

## Key Features

- **RAG Document Q&A:** Upload and parse documents (`document_parser.py`, `ingestion_worker.py`) for grounded answers across folders and files.
- **Ctrl+V Screenshot Knowledge Indexing:** Paste screenshots directly from your clipboard (`screenshot_kb.py`) to extract and index visual notes into your knowledge base.
- **SM-2 Spaced Repetition:** Schedules review intervals based on recall performance to build long-term retention.
- **Adaptive Quizzes:** Generates targeted practice quizzes (`quiz_services.py`) tailored to your indexed study materials.
- **Shared Workspaces & Session Security:** Includes shared workspace views, authentication, and session protection (`auth_services.py`, `security.py`, `SessionGuardian.jsx`).

---

## Tech Stack

- **Frontend:** React, Vite
- **Backend:** Python, FastAPI, Uvicorn
- **Database & Auth:** Supabase (PostgreSQL with Row Level Security)
- **Deployment:** Vercel (Frontend), Render (Backend)

---

## Repository Structure

```text
Project_Veda_New/
├── backend/
│   ├── ai_services.py         # Embeddings, RAG retrieval, and AI response generation
│   ├── auth_services.py       # User authentication and token handling
│   ├── db_services.py         # Supabase / PostgreSQL database operations
│   ├── document_parser.py     # Document text extraction and chunking
│   ├── ingestion_worker.py    # Background document indexing pipeline
│   ├── llm_router.py          # Model routing and fallback handling
│   ├── main.py                # FastAPI application entrypoint
│   ├── quiz_services.py       # Adaptive quiz generation and SM-2 logic
│   ├── requirements.txt       # Python dependencies
│   ├── schema.sql             # Database schema and RLS policies
│   ├── screenshot_kb.py       # Screenshot OCR/vision indexing pipeline
│   └── security.py            # Security middleware and validation
└── frontend/
    ├── index.html             # App shell, SEO meta tags, and Google verification
    ├── package.json           # Frontend dependencies and Vite scripts
    ├── public/
    │   ├── robots.txt         # Crawler rules
    │   ├── sitemap.xml        # Sitemap for search indexing
    │   ├── veda-banner.png    # Open Graph preview banner
    │   └── veda-icon.png      # App favicon and icon
    └── src/
        ├── App.jsx            # Main application layout and routing
        ├── api.js             # Backend API client
        ├── main.jsx           # React entrypoint
        └── components/        # Auth, ChatInterface, Sidebar, Settings, SessionGuardian, SharedWorkspaceView, SaveScreenshotToNotesButton

---

## Local Development Setup
1. Clone the repository
git clone [https://github.com/abhij5681-eng/Project_Veda_New.git](https://github.com/abhij5681-eng/Project_Veda_New.git)
cd Project_Veda_New

2. Backend Setup
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --reload

3. Frontend Setup
Bash
cd frontend
npm install
npm run dev