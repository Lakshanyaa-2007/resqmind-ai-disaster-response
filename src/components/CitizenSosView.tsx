import React, { useRef, useState } from 'react';
import { MapPin, Mic, PhoneCall, Search, Square } from 'lucide-react';
import { api } from '../api/client';

const CHENNAI_LANDMARKS = [
  { label: 'Velachery – Vijaya Nagar / Bypass', lat: 12.9815, lng: 80.2180 },
  { label: 'Tambaram – East / Railway Station', lat: 12.9249, lng: 80.1000 },
  { label: 'Adyar – Sardar Patel Rd / Bridge', lat: 13.0012, lng: 80.2565 },
  { label: 'Saidapet – Anna Salai / Subway', lat: 13.0213, lng: 80.2231 },
  { label: 'Kodambakkam – Arcot Rd Junction', lat: 13.0521, lng: 80.2255 },
  { label: 'T. Nagar – Panagal Park', lat: 13.0418, lng: 80.2341 },
  { label: 'Mylapore – Santhome High Rd', lat: 13.0368, lng: 80.2676 },
  { label: 'Guindy – Industrial Estate', lat: 13.0067, lng: 80.2206 },
];

interface CitizenSosViewProps {
  activeMissionId: string;
  onSosSubmitted: () => void;
}

export const CitizenSosView: React.FC<CitizenSosViewProps> = ({
  activeMissionId,
  onSosSubmitted,
}) => {
  const [category, setCategory] = useState('Flood / Trapped');
  const [description, setDescription] = useState('');
  const [peopleAffected, setPeopleAffected] = useState('');
  const [locationMode, setLocationMode] = useState<'gps' | 'manual'>('manual');
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [manualLandmark, setManualLandmark] = useState(CHENNAI_LANDMARKS[0].label);
  const [gpsStatus, setGpsStatus] = useState<string>('GPS not requested yet (explicit permission required).');
  const [photo, setPhoto] = useState<File | null>(null);
  const [consentGiven, setConsentGiven] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [recording, setRecording] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    incidentId: string;
    status: string;
    createdAt: string;
    disclaimer: string;
  } | null>(null);

  // Status tracker
  const [lookupId, setLookupId] = useState('');
  const [lookupResult, setLookupResult] = useState<{
    incidentId: string;
    category: string;
    status: string;
    locationSource: string;
    approximateArea: string;
    createdAt: string;
  } | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  const requestGpsLocation = () => {
    if (!('geolocation' in navigator)) {
      setGpsStatus('Browser geolocation unavailable. Use manual locality selection below.');
      setLocationMode('manual');
      return;
    }
    setGpsStatus('Requesting one-time GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(6)));
        setLng(Number(pos.coords.longitude.toFixed(6)));
        setLocationMode('gps');
        setGpsStatus(`GPS captured (${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}). Continuous tracking is OFF.`);
      },
      (err) => {
        setLocationMode('manual');
        setGpsStatus(`GPS permission denied or unavailable (${err.message}). Using manual locality fallback.`);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  };

  const toggleVoiceSos = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      speechRecRef.current?.stop();
      setRecording(false);
      return;
    }

    setVoiceStatus(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setVoiceStatus('Microphone recording is unavailable in this browser. Type your emergency note below.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
      };
      mr.start();
      setRecording(true);
      setVoiceStatus('Recording voice SOS... Speak clearly.');

      // Optional Web Speech API transcription where supported
      const SpeechRecCtor =
        (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

      if (SpeechRecCtor) {
        const rec = new SpeechRecCtor() as {
          continuous: boolean;
          interimResults: boolean;
          lang: string;
          onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
          onerror: () => void;
          start: () => void;
          stop: () => void;
        };
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-IN';
        rec.onresult = (ev) => {
          const textParts: string[] = [];
          for (let i = 0; i < ev.results.length; i++) {
            textParts.push(ev.results[i][0].transcript);
          }
          const combined = textParts.join(' ').trim();
          setVoiceTranscript(combined);
          if (!description) setDescription(combined);
        };
        rec.onerror = () => {
          setVoiceStatus('Audio recorded. Speech-to-text unavailable; please verify text description.');
        };
        rec.start();
        speechRecRef.current = rec;
      } else {
        setVoiceStatus('Audio recorded. Browser speech-to-text unsupported; please add a short text note.');
      }
    } catch {
      setVoiceStatus('Microphone permission denied or unavailable. Use text input instead.');
      setRecording(false);
    }
  };

  const sendSos = async (quickEmergency = false) => {
    setError(null);
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('missionId', activeMissionId);
      fd.append('category', category);
      fd.append(
        'description',
        description.trim() ||
          (quickEmergency ? `One-tap emergency SOS (${category})` : 'Citizen emergency assistance requested'),
      );
      if (peopleAffected.trim() !== '') {
        fd.append('peopleAffected', peopleAffected);
      }

      if (locationMode === 'gps' && lat !== null && lng !== null) {
        fd.append('locationSource', 'gps');
        fd.append('lat', String(lat));
        fd.append('lng', String(lng));
      } else {
        const matched = CHENNAI_LANDMARKS.find((l) => l.label === manualLandmark);
        fd.append('locationSource', 'manual');
        fd.append('manualLandmark', manualLandmark);
        if (matched) {
          fd.append('lat', String(matched.lat));
          fd.append('lng', String(matched.lng));
        }
      }

      fd.append('consentGiven', String(consentGiven));
      if (consentGiven) {
        if (contactName.trim()) fd.append('contactName', contactName.trim());
        if (contactPhone.trim()) fd.append('contactPhone', contactPhone.trim());
      }
      if (voiceTranscript.trim()) {
        fd.append('voiceTranscript', voiceTranscript.trim());
      }
      if (photo) {
        fd.append('photo', photo);
      }

      const res = await api.submitSos(fd);
      setConfirmation(res);
      setLookupId(res.incidentId);
      onSosSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit SOS request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupResult(null);
    try {
      const res = await api.checkSosStatus(lookupId);
      setLookupResult(res);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Incident not found.');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Fast One-Tap Citizen Emergency SOS */}
      <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Citizen Emergency SOS</h2>
            <p className="text-xs text-slate-500">
              No login required. Saves immediately to coordinator queue without waiting for AI analysis.
            </p>
          </div>
          <a
            href="tel:112"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <PhoneCall className="h-4 w-4 text-orange-400" />
            Call 112 Emergency
          </a>
        </div>

        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          <strong>Important Notice:</strong> Submitting an SOS in ResQMind AI notifies disaster coordinators in this system but does <strong>not</strong> automatically dial or dispatch government 112 emergency services. If you are in immediate danger, tap <strong>Call 112 Emergency</strong>.
        </div>

        {/* Large One-Tap SOS Button */}
        <button
          type="button"
          disabled={submitting}
          onClick={() => sendSos(true)}
          className="w-full rounded-xl bg-red-600 px-6 py-5 text-center text-white shadow-sm transition-colors hover:bg-red-700 disabled:opacity-50"
        >
          <div className="text-xl font-bold tracking-tight">
            {submitting ? 'SENDING SOS...' : 'TAP FOR IMMEDIATE EMERGENCY SOS'}
          </div>
          <div className="mt-1 text-xs text-red-100">
            Sends current GPS or selected landmark immediately to rescue coordinators
          </div>
        </button>

        {confirmation && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950">
            <div className="text-sm font-bold">
              SOS Confirmed · Incident ID: <span className="font-mono">{confirmation.incidentId}</span>
            </div>
            <p className="mt-1">Status: {confirmation.status} · Saved at {new Date(confirmation.createdAt).toLocaleTimeString()}</p>
            <p className="mt-1 text-emerald-800">{confirmation.disclaimer}</p>
          </div>
        )}

        {/* Location Sharing (Explicit Permission + Manual Fallback) */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">Location (One-Time GPS or Manual Landmark)</span>
            <button
              type="button"
              onClick={requestGpsLocation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <MapPin className="h-3.5 w-3.5 text-orange-600" />
              Share GPS Location
            </button>
          </div>
          <p className="text-xs text-slate-600">{gpsStatus}</p>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Manual Locality / Landmark Fallback
            </label>
            <select
              value={manualLandmark}
              onChange={(e) => {
                setManualLandmark(e.target.value);
                setLocationMode('manual');
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
            >
              {CHENNAI_LANDMARKS.map((l) => (
                <option key={l.label} value={l.label}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Optional Details (Short & Accessible) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Emergency Category (Optional)</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            >
              <option value="Flood / Trapped">Flood / Trapped</option>
              <option value="Trapped on Rooftop">Trapped on Rooftop</option>
              <option value="Medical Emergency">Medical Emergency</option>
              <option value="Building / Structural Damage">Building / Structural Damage</option>
              <option value="Blocked Road / Fallen Utility Pole">Blocked Road / Fallen Utility Pole</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Number of People Affected (Optional)</label>
            <input
              type="number"
              min="1"
              max="500"
              placeholder="e.g. 4"
              value={peopleAffected}
              onChange={(e) => setPeopleAffected(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
            />
          </div>
        </div>

        {/* Voice SOS + Description */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs font-medium text-slate-700">Situation Note or Voice SOS (Optional)</label>
            <button
              type="button"
              onClick={toggleVoiceSos}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold ${
                recording
                  ? 'bg-red-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {recording ? <Square className="h-3 w-3" /> : <Mic className="h-3.5 w-3.5 text-orange-600" />}
              {recording ? 'Stop Voice SOS' : 'Record Voice SOS'}
            </button>
          </div>
          {voiceStatus && <p className="mb-1.5 text-xs text-slate-600">{voiceStatus}</p>}
          <textarea
            rows={2}
            placeholder="Briefly describe water level, floor, or medical need..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Optional Photograph (JPG/PNG)</label>
            <input
              type="file"
              accept=".jpg,.jpeg,.png"
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
              className="w-full text-xs text-slate-600"
            />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
              />
              <span>Share contact details with authorised rescue coordinators only</span>
            </label>
          </div>
        </div>

        {consentGiven && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              placeholder="Your Name (optional)"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <input
              type="tel"
              placeholder="Phone Number (optional)"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
          </div>
        )}

        {error && <p className="text-xs font-medium text-red-600">{error}</p>}

        <button
          type="button"
          disabled={submitting}
          onClick={() => sendSos(false)}
          className="rounded-lg bg-orange-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
        >
          Submit Detailed SOS Request
        </button>
      </div>

      {/* Right: Public Non-PII Incident Status Tracker */}
      <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
        <h3 className="text-base font-semibold text-slate-900">Track SOS Incident Status</h3>
        <p className="text-xs text-slate-500">
          Enter your incident ID (e.g., <span className="font-mono">SOS-DEMO-1041</span>) to check triage progress. Personal contact information is never displayed publicly.
        </p>

        <form onSubmit={handleLookup} className="flex gap-2">
          <input
            type="text"
            required
            placeholder="SOS-XXXXX"
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono uppercase"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Search className="h-3.5 w-3.5" />
            Check
          </button>
        </form>

        {lookupError && <p className="text-xs font-medium text-red-600">{lookupError}</p>}

        {lookupResult && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono font-bold text-slate-900">{lookupResult.incidentId}</span>
              <span className="font-semibold uppercase text-orange-600">{lookupResult.status}</span>
            </div>
            <div className="text-slate-700">Category: {lookupResult.category}</div>
            <div className="text-slate-600">Area: {lookupResult.approximateArea}</div>
            <div className="text-slate-500">
              Submitted: {new Date(lookupResult.createdAt).toLocaleString()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
