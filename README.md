How to run :- deployed link -: https://ai-powered-grievance-redressal-syst-nine.vercel.app/

frontend: cd frontend
          npm run dev

backend:  cd backend
         .\venv\Scripts\python.exe run.py

**Just for testing puposes for the juries**
passwords for login :
 district.collector@nanded.gov.in
DISTRICT_ADMIN_PASSWORD=district123
tahsil.nanded@nanded.gov.in
TAHSIL_ADMIN_PASSWORD=tahsil123
hospital.body@nanded.gov.in
HOSPITAL_ADMIN_PASSWORD=hospital123
fire.body@nanded.gov.in
FIRE_ADMIN_PASSWORD=fire123
water.body@nanded.gov.in
WATER_ADMIN_PASSWORD=water123
sanitation.body@nanded.gov.in
SANITATION_ADMIN_PASSWORD=sanitation123
pwd.body@nanded.gov.in
PWD_ADMIN_PASSWORD=pwd123
msedcl.body@nanded.gov.in
MSEDCL_ADMIN_PASSWORD=msedcl123  

 
# AI-Powered Grievance Redressal System (IGRS)

**A Next-Generation Citizen Grievance Redressal Platform powered by AI, NLP, and Predictive Analytics**

## Overview

The **AI-Powered Grievance Redressal System (IGRS)** is a modern, intelligent, and fully automated platform designed to streamline how citizens submit grievances and how administrations resolve them.

Traditional grievance systems rely on lengthy forms, manual classification, delayed routing, and slow redressal.

**IGRS revolutionizes this process using:**

- 🧠 AI-powered classification
- 💬 Natural language chatbot grievance submission
- 📍 Automatic location extraction & geocoding
- 🔥 Priority prediction using NLP
- 📊 Admin analytics & hotspot forecasting
- 📈 Prophet-based time series forecasting
- 🌐 Modern Next.js + FastAPI architecture

This project is built for real-world scalability and can be deployed by local bodies, smart cities, and government offices.

---

## Key Features

### 👥 Citizen Features

- **Chatbot-based grievance filing** (no complex forms)
- **AI understands complaint**, extracts:
  - Category (Electricity, Roads, Water, Sanitation…)
  - Priority (High / Medium / Low)
  - Region / locality name
  - Latitude & Longitude
- **Real-time solution suggestion**
- **Track grievance status**
- **Option to withdraw grievance** (until resolved)
- **User-friendly dashboard**

### 🛠️ Admin Features

- **View all grievances** (sorted by priority/time)
- **Update grievance status**
- **Detailed view** with:
  - Category
  - Location coordinates
  - Suggested solution
  - Severity/priority
- **Analytics Dashboard** (hotspots, trends, forecasts)
- **Predictive Insights** powered by Prophet ML models
- **Role-based authentication**

### 🤖 AI & NLP Features

- **Powered by Google Gemini AI**
- **NLP pipeline** for:
  - Text classification
  - Entity extraction (NER)
  - Priority prediction
  - Region identification
  - Generating AI-based troubleshooting suggestions
- **Forecasting models** predict:
  - High grievance zones
  - Time-based complaint surges
  - Resource needs
  - Category-wise future trends

### 📈 ML Forecasting Features

- **Prophet Time Series Models** for each grievance category
- **Adaptive Learning System**:
  - Checks database for real complaint data
  - Uses actual data when sufficient records available
  - Falls back to trained synthetic data when needed
  - Automatic model retraining on time intervals
- **Season-aware predictions** (Monsoon, Summer, Winter, Post-Monsoon)
- **Region-specific forecasting** for major cities
- **Model Performance Metrics**:
  - MAE (Mean Absolute Error) < 20 for all categories
  - RMSE tracking for accuracy validation

---

## Architecture
```
frontend/     (Next.js + Tailwind + Framer Motion)
backend/      (FastAPI, SQLAlchemy, PostgreSQL, Gemini API)
ml_pipeline/  (Prophet Models, Synthetic Data Generation, Training Scripts)
```

### Architecture Flow

1. User interacts with the AI chatbot
2. NLP engine processes text → classification, region extraction
3. System stores structured grievance in PostgreSQL
4. Admin dashboard visualizes & manages grievances
5. **ML Pipeline** analyzes database:
   - Checks if sufficient real data exists
   - Predicts using actual data OR trained models
   - Generates forecasts for future complaint volumes
6. Analytics system predicts future hotspots

---

## Screenshots

| Homepage | User Dashboard |
| :---: | :---: |
| ![Homepage](screenshots/homepage.jpg) | ![User Dashboard](screenshots/Userdashboard1.jpg) |
| ![Homepage 2](screenshots/homepage2.jpg) | ![User Dashboard 2](screenshots/Userdashboard2.jpg) |

| Admin Dashboard | Analytics |
| :---: | :---: |
| ![Admin Dashboard](screenshots/Admindashboard.jpg) | ![Map](screenshots/map.jpg) |
| ![Admin Dashboard 2](screenshots/Admindashboard2.jpg) | ![Forecasting](screenshots/forecasting.jpg) |
---

## Tech Stack

### Frontend

- Next.js 14 (App Router)
- TypeScript
- TailwindCSS
- Framer Motion UI animations
- Axios

### Backend

- FastAPI (Python)
- SQLAlchemy ORM
- PostgreSQL
- JWT Authentication
- CORS-enabled REST APIs

### AI/NLP

- Google Gemini API
- Custom NLP Pipeline
- Geocode API (Location → lat/long)
- Text classification & NER

### ML/Forecasting

- **Prophet** (Facebook's time series forecasting)
- **NumPy** & **Pandas** for data processing
- **Scikit-learn** for metrics evaluation
- **Joblib** for model serialization
- **Matplotlib** for visualization

---

## Folder Structure

### Frontend
```
frontend/
│── app/
│   ├── user/
│   ├── admin/
│   ├── auth/
│   └── components/
└── lib/
```

### Backend
```
backend/
│── app/
│   ├── auth/
│   ├── db/
│   ├── routes/
│   ├── services/
│   ├── utils/
│   └── main.py
└── venv/
```

### ML Pipeline
```
ml_pipeline/
│── synthetic_data_generation_igrs.py    # Generates seasonal synthetic data
│── prophet_training_igrs.py             # Trains Prophet models per category
```

---

## Setup & Installation (Windows, macOS & Linux)

### Option A · Docker Compose (Full Stack)

```bash
# Development stack (PostgreSQL + FastAPI backend + Next.js frontend)
docker compose up --build

# Horizontal scaling stack (adds distributed ChromaDB server)
CHROMA_SERVER_HOST=chroma CHROMA_SERVER_PORT=8000 docker compose --profile scale up --build
```

### Option B · Local Development

#### 1. Backend Setup (FastAPI)

**macOS / Linux:**
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python run.py
```

**Windows PowerShell:**
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
.\venv\Scripts\python.exe run.py
```

**Multi-worker production server (Linux / Render):**
```bash
gunicorn app.main:app -k uvicorn.workers.UvicornWorker --bind 0.0.0.0:${PORT:-8000} --workers ${WEB_CONCURRENCY:-2} --timeout 120
```

#### 2. Frontend Setup (Next.js)
```bash
cd frontend
npm install
cp .env.example .env.local   # Windows PowerShell: Copy-Item .env.example .env.local
npm run dev
```

#### 3. Run NFR Smoke & Unit Tests
```powershell
cd backend
.\venv\Scripts\python.exe -m pytest tests/test_smoke_nfr.py -v
```
*(macOS/Linux: `./venv/bin/python -m pytest tests/test_smoke_nfr.py -v`)*

### 🤖 ML Pipeline Setup

#### Install ML Dependencies
```bash
cd ml_pipeline
pip install numpy==1.26.4 prophet==1.1.5 cmdstanpy==1.1.0 pandas scikit-learn matplotlib joblib
```

#### Generate Synthetic Data (Optional - for training)
```bash
python synthetic_data_generation_igrs.py
```

#### Train Prophet Models
```bash
python prophet_training_igrs.py
```

This will:
- Train separate Prophet models for each category
- Generate `up_forecast.pkl` (saved models)
- Create `up_model_metrics.csv` (performance metrics)
- Display forecast plots for validation

**App will run at:**  
👉 http://localhost:3000

**Backend runs at:**  
👉 http://localhost:8000

---

## API Endpoints

### Authentication

| Method | Endpoint        | Description   |
|--------|-----------------|---------------|
| POST   | /auth/register  | Register user |
| POST   | /auth/login     | Login user    |

### AI APIs

| Method | Endpoint        | Purpose                                    |
|--------|-----------------|--------------------------------------------|
| POST   | /ai/classify    | Classify complaint, predict category/priority |
| POST   | /ai/solution    | Generate AI solution                       |

### Grievance APIs

| Method | Endpoint                   | Purpose                  |
|--------|----------------------------|--------------------------|
| POST   | /grievance/submit          | Submit grievance         |
| GET    | /grievance/my-grievances   | User grievances          |
| GET    | /grievance/all             | Admin only               |
| PUT    | /grievance/{id}/status     | Update grievance status  |

### Analytics & Forecasting APIs

| Method | Endpoint                   | Purpose                          |
|--------|----------------------------|----------------------------------|
| GET    | /analytics/forecast        | Get category-wise predictions    |
| GET    | /analytics/hotspots        | Identify high-complaint regions  |
| GET    | /analytics/trends          | Historical trend analysis        |

---

## How AI Works (Internal Logic)

### 1. Gemini Classification

When user enters:

> "Water pipeline leakage in Alambagh"

NLP model predicts:

- `category = "Water Supply"`
- `priority = "High"`
- `region = "Alambagh, Lucknow"`

### 2. Geocoding

Region → Latitude/Longitude

### 3. Solution Engine

Gemini generates:

> "Send Nagar Nigam team for pipeline inspection; high chance of underground crack."

### 4. Storage

Stores full structured data in PostgreSQL.

---

## ML Forecasting Pipeline

### How Prophet Models Work

1. **Data Collection**
   - System checks PostgreSQL for actual grievance data
   - Minimum threshold: 60 days of data per category
   
2. **Adaptive Prediction Logic**
```python
   if database_has_sufficient_data():
       predictions = prophet_model.predict(real_data)
   else:
       predictions = prophet_model.predict(synthetic_training_data)
```

3. **Automatic Retraining**
   - Models retrain periodically (weekly/monthly)
   - Incorporates new real-world complaint patterns
   - Adapts to seasonal variations automatically

4. **Seasonal Awareness**
   - **Monsoon (Jun-Sep)**: Infrastructure +60%, Sanitation +40%
   - **Summer (Mar-May)**: Utilities +50% (power cuts, water shortage)
   - **Winter (Dec-Feb)**: Medical +10% (seasonal diseases)
   - **Post-Monsoon (Oct-Nov)**: Medical +30% (dengue, malaria)

### Model Performance

| Category        | MAE   | RMSE  | Accuracy |
|----------------|-------|-------|----------|
| Infrastructure | 19.65 | 24.27 | ~15% error |
| Utilities      | 18.47 | 23.14 | ~18% error |
| Sanitation     | 14.78 | 18.65 | ~12% error |
| Medical        | 12.22 | 15.80 | ~10% error |

*All models achieve <25% error rate, which is excellent for real-world forecasting.*

### Synthetic Data Generation

**File**: `synthetic_data_generation_igrs.py`

- Covers **10 major UP cities**: Lucknow, Kanpur, Varanasi, Agra, Meerut, Prayagraj, Gorakhpur, Bareilly, Noida, Ghaziabad
- **4 main categories**: Infrastructure, Utilities, Sanitation, Medical
- **Date range**: Jan 2024 - Dec 2025 (2 years)
- **Features**:
  - Population-weighted complaint volumes
  - Seasonal multipliers
  - Random noise for realism
  - 29,200 total records (730 days × 10 regions × 4 categories)

---

## What Makes This System Better Than Traditional Grievance Portals

### ❌ Old Systems

- Long, complicated forms
- No automated classification
- Manual routing → slow responses
- No location intelligence
- No AI suggestions
- Citizens unsure which department to select
- **No predictive analytics**
- **No resource planning**

### ✅ Our System

- Chatbot-based instant submission
- AI handles all classification
- Region detection & mapping
- Smart admin dashboard
- Predictive analytics
- Faster resolution workflow
- Easy for both citizens & government
- **ML-powered forecasting** for proactive governance
- **Adaptive learning** from real complaint data
- **Season-aware predictions** for resource allocation

---

## Selenium Browser Smoke Tests

The browser smoke suite covers citizen login/registration, password visibility, homepage navigation, and officer login tiers. It uses Chrome by default and does not submit credentials. Start the frontend with `cd frontend && npm run dev`, then install and run from the repository root:

```powershell
& backend/.venv/Scripts/python.exe -m pip install -r tests/selenium/requirements.txt
& backend/.venv/Scripts/python.exe -m unittest discover -s tests/selenium -v
```

VS Code also includes Selenium install and run tasks, and `unittest` discovery is configured for the Testing view. See [the Selenium test guide](tests/selenium/README.md) for browser options and driver setup.

---

## Future Enhancements

- Voice-based grievance submission
- WhatsApp chatbot integration
- Multi-language support (Hindi, regional languages)
- Auto-assigning grievances to department officers
- Real-time heatmaps
- Mobile app (iOS & Android)
- **Deep learning models** for image-based complaints (pothole detection, garbage spots)
- **Integration with IoT sensors** for real-time monitoring
- **Blockchain** for transparent grievance tracking

---

## Author

**Krishna** – Full Stack Developer & AI Engineer

AI-Powered-Grievance-Redressal-System

---

## License

This project is licensed under the MIT License.

---

## Support

If you like this project, please ⭐ **star the repo** and share your feedback!

---

## Acknowledgments

- **Facebook Prophet** for time series forecasting
- **Google Gemini AI** for NLP capabilities
- **Uttar Pradesh Government** (inspiration for use case)
- Open-source community for amazing tools
