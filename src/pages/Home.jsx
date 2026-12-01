import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import DistrictVillageSelector from '../components/DistrictVillageSelector';
import VerificationBadge from '../components/VerificationBadge';
import {
  Stethoscope,
  Activity,
  ShieldCheck,
  TrendingUp,
  BrainCircuit,
  MessageSquare,
  Users,
  CheckCircle2,
  ArrowRight,
  Database,
  Cpu,
  Lock,
  ChevronRight,
  Sparkles
} from 'lucide-react';

export default function Home() {
  const { login } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [demoDistrict, setDemoDistrict] = useState('ranchi');
  const [demoVillage, setDemoVillage] = useState('Angara');
  const [demoLoading, setDemoLoading] = useState(false);

  // Quick 1-click login helper
  const handleQuickLogin = async (email, password, role) => {
    setDemoLoading(true);
    try {
      const data = await login(email, password, role);
      if (role === 'doctor') {
        navigate('/doctor/dashboard');
      } else {
        navigate('/patient/dashboard');
      }
    } catch (err) {
      alert(err.message);
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Demo Quick-Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-emerald-950 to-slate-900 text-white text-xs py-2 px-4 border-b border-emerald-800/40">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-semibold text-emerald-300">CareRoute AI Live Sandbox:</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-slate-400 text-[11px]">Instant 1-Click Login:</span>
            <button
              onClick={() => handleQuickLogin('CRD-RAVI-0001', 'doctor123', 'doctor')}
              disabled={demoLoading}
              className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 font-bold text-white transition-all shadow-xs"
            >
              Dr. Ravi (Verified)
            </button>
            <button
              onClick={() => handleQuickLogin('CRD-SHARMA-0001', 'doctor123', 'doctor')}
              disabled={demoLoading}
              className="px-2.5 py-0.5 rounded bg-amber-600 hover:bg-amber-500 font-bold text-white transition-all shadow-xs"
              title="Test Anti-Scam Lock"
            >
              Unverified Doctor
            </button>
            <button
              onClick={() => handleQuickLogin('lakshmi@ruralcare.in', 'patient123', 'patient')}
              disabled={demoLoading}
              className="px-2.5 py-0.5 rounded bg-teal-700 hover:bg-teal-600 font-bold text-white transition-all shadow-xs"
            >
              Lakshmi (Patient)
            </button>
          </div>
        </div>
      </div>

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-12 pb-20 bg-gradient-to-b from-white via-emerald-50/20 to-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold shadow-sm">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              <span>Empowering Traveling Doctors with AI</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold text-slate-900 tracking-tight leading-tight">
              {t('homeHeadline')} <br />
              <span className="bg-clip-text text-transparent bg-gradient-to-r from-emerald-600 to-teal-500">
                {t('homeSubheadline')}
              </span>
            </h1>

            <p className="text-lg text-slate-600 leading-relaxed font-normal">
              {t('homeIntro')}
              {' '}{t('homeDetails')}
            </p>

            {/* Role Action Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl mx-auto pt-4">
              <Link
                to="/login"
                className="group p-5 rounded-2xl bg-white border-2 border-emerald-500/40 hover:border-emerald-600 shadow-md hover:shadow-xl transition-all text-left flex flex-col justify-between"
              >
                <div>
                  <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                    <Stethoscope className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 group-hover:text-emerald-700 transition-colors">
                    {t('doctorPortalTitle')}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    {t('doctorPortalDescription')}
                  </p>
                </div>
                <div className="mt-4 flex items-center text-xs font-bold text-emerald-700 gap-1">
                  <span>{t('enterWorkspace')}</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                </div>
              </Link>

              <Link
                to="/login"
                className="group p-5 rounded-2xl bg-white border-2 border-teal-500/40 hover:border-teal-600 shadow-md hover:shadow-xl transition-all text-left flex flex-col justify-between"
              >
                <div>
                  <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                    <Users className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 group-hover:text-teal-700 transition-colors">
                    {t('patientPortalTitle')}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    {t('patientPortalDescription')}
                  </p>
                </div>
                <div className="mt-4 flex items-center text-xs font-bold text-teal-700 gap-1">
                  <span>{t('accessPatientHealth')}</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                </div>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* District & Village Selector Live Interactive Showcase */}
      <section className="py-14 bg-white border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <div className="p-8 rounded-3xl bg-gradient-to-br from-slate-900 to-slate-800 text-white shadow-xl relative overflow-hidden">
            <div className="relative z-10 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold">
                <Database className="w-3.5 h-3.5" />
                <span>Cascading Administrative Hierarchy Requirement</span>
              </div>
              <h2 className="text-2xl font-bold tracking-tight">
                Dynamic District & Corresponding Village Selector
              </h2>
              <p className="text-slate-300 text-xs sm:text-sm max-w-2xl">
                Select any district below — the platform automatically queries the database and dynamically updates the corresponding rural sub-centers and village circuits:
              </p>

              <div className="pt-2 max-w-2xl bg-white/10 backdrop-blur-md p-5 rounded-2xl border border-white/15">
                <DistrictVillageSelector
                  selectedDistrict={demoDistrict}
                  onDistrictChange={setDemoDistrict}
                  selectedVillage={demoVillage}
                  onVillageChange={setDemoVillage}
                  className="text-slate-900"
                />
                <div className="mt-3 pt-3 border-t border-white/10 flex items-center justify-between text-xs text-emerald-300">
                  <span>Selected Circuit: <strong className="text-white">{demoVillage} Village, {demoDistrict.toUpperCase()} District</strong></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Anti-Scam Doctor Protection Showcase */}
      <section className="py-14 bg-slate-50 border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <h2 className="text-2xl font-bold text-slate-900">
              Anti-Scam Doctor Verification & Patient Protection
            </h2>
            <p className="text-xs text-slate-500 mt-2">
              Blueprint compliance: strict validation of education, NMC registration, and degree certificates prevents fraudulent impostors from accessing patient records.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <VerificationBadge
              isVerified={true}
              status="verified"
              regNumber="NMC-JH-2016-44821"
              council="Jharkhand State Medical Council (Verified & Active)"
              degree="MBBS, MD (Community Medicine) - RIMS Ranchi"
              showDetails={true}
            />
            <VerificationBadge
              isVerified={false}
              status="pending"
              regNumber="PENDING-REG-2026-99"
              council="Jharkhand State Medical Council (Application Under Review)"
              degree="MBBS (Provisional) - Private Medical Institute"
              showDetails={true}
            />
          </div>
        </div>
      </section>

      {/* Key Architectural Highlights */}
      <section className="py-16 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <TrendingUp className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-800">OLS Trend & Forecast Engine</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Calculates least-squares regression slope over 180-day time-series readings. Projects days until systolic BP breaches critical 160 mmHg threshold.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center">
                <MessageSquare className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-800">AI Health Guard & Real-Time Chat</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Bi-directional WebSocket messaging between patients and traveling doctors. Automatic AI symptom triaging flags emergency indicators instantly.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
                <BrainCircuit className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-800">Grounded Clinical Copilot</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Doctor AI copilot strictly references patient longitudinal records with visit citations. No LLM hallucinations on prescription generation.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto bg-slate-900 text-white text-xs py-8 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 text-center space-y-2">
          <div className="font-bold text-emerald-400">CareRoute AI Platform</div>
          <div className="text-slate-400">Empowering Traveling Doctors with AI</div>
          <div className="text-slate-500 text-[11px]">Key principle: AI supports, the doctor decides.</div>
        </div>
      </footer>
    </div>
  );
}
