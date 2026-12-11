# 🚗 DriveNow — Car Rental Management System

DriveNow is a full-stack, enterprise-grade Car Rental Management System developed for Bangladesh's inter-district and intra-city transportation ecosystem. The platform seamlessly handles vehicle discovery, customer reservations, route management, simulated payment gateways, and comprehensive administrative oversight.

---

## 📑 Table of Contents
- [✨ Key Features](#-key-features)
  - [Customer Portal](#customer-portal)
  - [Administrative Dashboard](#administrative-dashboard)
- [🛠️ Tech Stack & Architecture](#️-tech-stack--architecture)
- [📂 Project Directory Structure](#-project-directory-structure)
- [⚙️ Getting Started & Installation](#️-getting-started--installation)
  - [Prerequisites](#prerequisites)
  - [1. Backend Setup (Django REST Framework)](#1-backend-setup-django-rest-framework)
  - [2. Database Seeding](#2-database-seeding)
  - [3. Frontend Setup (React + Vite)](#3-frontend-setup-react--vite)
- [🚀 Default Credentials](#-default-credentials)
- [🔗 API Endpoints Overview](#-api-endpoints-overview)
- [👥 Development Team](#-development-team)
- [📄 License](#-license)

---

## ✨ Key Features

### 👤 Customer Portal
- **Fleet Discovery:** Browse real-time fleet inventory with interactive filtering, responsive car cards, specs, and pricing per day.
- **Route Selection & Custom Routes:** Select fixed highway routes (e.g., *Dhaka → Chittagong*, *Dhaka → Sylhet*, *Dhaka → Cox's Bazar*, *Dhaka → Khulna*, *Dhaka → Rajshahi*, *Dhaka → Barisal*) or provide a custom route if enabled by admin.
- **Interactive Booking:** Live cost calculator based on duration (days) and daily rental tariffs.
- **Simulated Payment Gateway:** Multi-channel simulated payment flow supporting Credit/Debit Cards, bKash, and Bank Transfers with real-time countdown timer.
- **Personalized User Dashboard:**
  - View Active Bookings with instant Pay Now triggers for pending transactions.
  - Comprehensive Rental History archive with booking & payment statuses.
  - Member profile management and account status inspection.
- **Secure Authentication:** Token-based authorization, form validation, and show/hide password toggles.

### 🛡️ Administrative Dashboard
- **Centralized Metrics:** Overview statistics covering total vehicles, active bookings, registered users, and processed transactions.
- **Car Inventory Management:**
  - Add new vehicles with image uploads, model details, pricing, routes, and custom route permissions.
  - Edit existing car details through a dedicated `/admin/cars/:id/edit` management interface.
  - Real-time car availability toggle (Available / Booked).
  - Vehicle deletion with cascading booking management.
- **Booking Lifecycle Control:** Approve, Cancel, or Mark Bookings as Complete.
- **Route Management:** Dynamically inspect and assign fleet vehicles to routes.
- **User Moderation:** View registered users and toggle account statuses (Active / Inactive).
- **Payment Audits:** Review transaction logs and associated booking references.

---

## 🛠️ Tech Stack & Architecture

### Backend
- **Framework:** Python 3.11 / Django 3.2.25 & Django REST Framework 3.14 (DRF)
- **Database:** MongoDB only (via `djongo==1.3.6` / `pymongo==3.12.3`). SQLite3 is used **only** for running automated unit tests via `car_rental_project.test_settings`.
- **Authentication:** Custom `ActiveTokenAuthentication` (`rest_framework.authtoken`) & Custom User Model (`UserProfile`)
- **File Handling:** Multipart/form-data parser with Pillow compression persisted to MongoDB (`Car.image_data`) and served at `/api/cars/<id>/image/`

### Tracking Microservice (`tracking_service/`)
- **Runtime:** Node.js (Express 5 + Socket.IO + MongoDB driver)
- **Authentication:** Reuses Django DRF tokens from MongoDB (`authtoken_token` + `backend_userprofile`), enforces admin/booking-owner access, and restricts CORS via `ALLOWED_ORIGINS`.

### Frontend
- **Framework:** React 18 (SPA) powered by Vite build tool
- **Routing:** React Router v6
- **Styling:** Tailwind CSS (Custom color schemes: *sage*, *cream*, *dark*, *warm*)
- **Icons & UI:** Lucide React icons for a modern, emoji-free interface
- **Animations:** Reveal scroll triggers & interactive transition states

---

## 📂 Project Directory Structure

```plaintext
Drivenow-Car-Rental-Management-System/
├── backend/
│   ├── backend/
│   │   ├── admin.py               # Django Admin definitions
│   │   ├── models.py              # UserProfile, Car, Booking, Payment models
│   │   ├── serializers.py         # DRF Serializers for validation & serialization
│   │   ├── views.py               # Authentication, booking, payment & admin views
│   │   ├── urls.py                # REST API route mappings
│   │   └── tests.py               # Unit & integration test suites
│   ├── car_rental_project/
│   │   ├── settings.py            # MongoDB / SQLite configuration & CORS settings
│   │   ├── urls.py                # Root URL dispatcher
│   │   └── wsgi.py
│   ├── media/cars/                # Uploaded car image assets
│   ├── seed_mongo.py              # Database seeder script
│   ├── requirements.txt           # Python dependencies
│   └── manage.py
├── frontend/
│   ├── src/
│   │   ├── api/                   # Fetch client and endpoint mappings
│   │   ├── components/            # Reusable UI (Navbar, Footer, CarCard, Modals, etc.)
│   │   ├── context/               # AuthContext & Toast notification provider
│   │   ├── pages/                 # Home, Booking, Payment, Dashboard, Login, Register
│   │   │   └── admin/             # Admin layout, dashboard, car edit, booking tables
│   │   ├── utils/                 # Formatters, async hooks & helpers
│   │   ├── App.jsx                # Route declarations
│   │   └── main.jsx
│   ├── public/images/             # Static car image assets
│   ├── package.json               # Node.js dependencies
│   ├── tailwind.config.js         # Theme & color configuration
│   └── vite.config.js
├── run-backend.bat                # Windows one-click backend launcher
├── run-frontend.bat               # Windows one-click frontend launcher
└── README.md
```

---

## ⚙️ Getting Started & Installation

### Prerequisites
- **Python:** 3.11 installed
- **Node.js:** v18+ & npm installed
- **MongoDB:** Local or Atlas MongoDB instance (`MONGODB_URI`, defaults to `mongodb://localhost:27017`)

### 1. Backend Setup (Django REST Framework)
Open a terminal in the root directory:
```bash
cd backend

# Copy example env and set DJANGO_DEBUG=1 for local dev
cp .env.example .env

# Create and activate virtual environment
python3.11 -m venv .venv
source .venv/bin/activate       # On Windows: .venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Run migrations
python manage.py migrate

# Start backend server (set DJANGO_DEBUG=1 in backend/.env)
python manage.py runserver
```
The backend API will start at `http://127.0.0.1:8000/`.

### Running Tests (SQLite in-memory, no MongoDB required)
```bash
cd backend
python manage.py makemigrations --check --dry-run --settings=car_rental_project.test_settings
python manage.py test backend --settings=car_rental_project.test_settings

cd ../tracking_service
npm test
```

### 2. Database Seeding (Optional but Recommended)
To seed initial vehicles, routes, and admin users into the database:
```bash
python3 seed_mongo.py
```

### 3. Frontend Setup (React + Vite)
Open a second terminal in the root directory:
```bash
cd frontend

# Install packages
npm install

# Run Vite dev server
npm run dev
```
The client app will launch at `http://localhost:5173/`.


## 🚀 Admin Seeding & Credentials

- **Admin Login URL:** `http://localhost:5173/admin/login`
- Admin accounts are **not** hardcoded. Set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (and optionally `SEED_ADMIN2_EMAIL` / `SEED_ADMIN2_PASSWORD`) in `backend/.env` before running `python seed_mongo.py`.
- *(Regular users can register new accounts directly from the `/register` page).*

---

## 🚀 Deploying (Render + Vercel)

1. **Render — Backend service (`drivenow-backend`) environment variables:**
   - `CORS_ALLOWED_ORIGINS`: The Vercel frontend URL, e.g. `https://<your-app>.vercel.app` (separate multiple URLs with commas). **Required:** if empty, the browser blocks every API call from the frontend.
   - `DJANGO_ALLOWED_HOSTS`: Optional. The default already includes `drivenow-online-car-rental-management.onrender.com`.
   - `DJANGO_SECRET_KEY`: Generated by Render (`generateValue: true`).
   - `DJANGO_DEBUG`: `0`.
   - `MONGODB_URI`: Your existing MongoDB connection string.

2. **Render — Tracking service (`drivenow-tracking`) environment variables:**
   - `ALLOWED_ORIGINS`: The same Vercel frontend URL. **Required:** if empty, only `http://localhost:5173` is allowed.
   - `MONGODB_URI` and `BACKEND_URL`: Your existing values.

3. **Vercel (Frontend):**
   - `VITE_TRACKING_URL` must be set to the real public URL of the `drivenow-tracking` service, either in `frontend/.env.production` or as a Vercel environment variable.
   - **Redeploy** after changing `VITE_TRACKING_URL`, because Vite bakes environment variables in at build time.

4. **Changing the admin password on the live database:**
   - Open a shell on the Render backend service (`drivenow-backend`) and run:
     ```bash
     python manage.py changepassword admin@drivenow.com
     ```
   - Repeat for any other admin account.

5. **Seeding a fresh database:**
   - Set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (and optionally `SEED_ADMIN2_EMAIL` / `SEED_ADMIN2_PASSWORD`), then run:
     ```bash
     python seed_mongo.py
     ```

---

## 🔗 API Endpoints Overview

| Method | Endpoint | Description | Access |
|---|---|---|---|
| `POST` | `/api/auth/register/` | Register new user account | Public |
| `POST` | `/api/auth/login/` | User token login | Public |
| `POST` | `/api/auth/admin-login/`| Superuser token login | Public |
| `GET` | `/api/auth/me/` | Current user profile | Authenticated |
| `GET` | `/api/health/` | Service & MongoDB health check | Public |
| `GET` | `/api/cars/` | List all vehicles | Public |
| `GET` | `/api/cars/<id>/` | Detailed car specification | Public |
| `GET` | `/api/cars/<id>/image/` | Serve persisted car image | Public |
| `GET` | `/api/cars/<id>/location/` | Get car location | Auth / Owner |
| `GET` | `/api/routes/` | Active routes & car counts | Public |
| `GET` / `POST` | `/api/bookings/` | Get user bookings / Create booking | Authenticated |
| `GET` | `/api/bookings/<id>/` | Booking details | Owner |
| `POST` | `/api/bookings/<id>/return/` | Return rented car | Owner |
| `POST` | `/api/payments/process/`| Process booking payment | Authenticated |
| `GET` | `/api/admin/stats/` | Dashboard metrics | Admin Only |
| `GET` / `POST` | `/api/admin/cars/` | View / Add fleet vehicle | Admin Only |
| `PATCH` / `DELETE`| `/api/admin/cars/<id>/`| Edit vehicle details / Delete | Admin Only |
| `POST` | `/api/admin/cars/<id>/toggle/`| Toggle availability | Admin Only |
| `GET` | `/api/admin/bookings/` | List all bookings | Admin Only |
| `POST` | `/api/admin/bookings/<id>/<action>/`| Approve, cancel, complete booking | Admin Only |
| `GET` | `/api/admin/users/` | List all users | Admin Only |
| `POST` | `/api/admin/users/<id>/toggle/` | Activate or deactivate user | Admin Only |
| `GET` | `/api/admin/payments/` | List all payments | Admin Only |
| `GET` | `/api/admin/locations/` | List all car locations | Admin Only |
| `POST` | `/api/admin/locations/<id>/update/` | Update car location | Admin Only |

---

## 👥 Development Team

- **Estiak Ahmmed Sami** (ID: 20245103039) — *Frontend Development*
- **Sayma Rahman** (ID: 20245103060) — *Frontend Development*
- **Mijanur Rahman** (ID: 20245103053) — *Backend Development & Database Architecture*
- **Nafisa Akter** (ID: 20245103042) — *Database Architecture & Management*

---

## 📄 License
This project is developed for educational and academic assessment purposes as part of the 7th Semester Software Engineering Curriculum.
