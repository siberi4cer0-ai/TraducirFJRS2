
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { SUPPORTED_LANGUAGES, TranslationRecord } from './types';
import { db } from './services/db';
import { translateText, speakText } from './services/gemini';
import { 
  Languages, 
  Volume2, 
  History, 
  Trash2, 
  ArrowRightLeft, 
  Copy, 
  Check, 
  Sparkles,
  Search,
  Cloud,
  Database,
  Eraser,
  SearchCode,
  ArrowRight,
  Mic,
  MicOff
} from 'lucide-react';

const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

const App: React.FC = () => {
  const [isStarted, setIsStarted] = useState(false);
  const [sourceText, setSourceText] = useState('');
  const [translatedText, setTranslatedText] = useState('');
  const [sourceLang, setSourceLang] = useState('auto');
  const [targetLang, setTargetLang] = useState('es');
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [history, setHistory] = useState<TranslationRecord[]>([]);
  const [isCopied, setIsCopied] = useState(false);
  const [fetchType, setFetchType] = useState<'cloud' | 'local' | 'hybrid' | null>(null);
  
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  const loadHistory = useCallback(async () => {
    const items = await db.getRecentHistory(15);
    setHistory(items);
  }, []);

  useEffect(() => {
    if (isStarted) {
      loadHistory();
    }
  }, [isStarted, loadHistory]);

  useEffect(() => {
    if (SpeechRecognition) {
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = sourceLang === 'auto' ? navigator.language : sourceLang;

      recognitionRef.current.onresult = (event: any) => {
        let fullTranscript = '';
        for (let i = 0; i < event.results.length; i++) {
          fullTranscript += event.results[i][0].transcript;
        }
        setSourceText(fullTranscript);
      };

      recognitionRef.current.onerror = () => setIsListening(false);
      recognitionRef.current.onend = () => setIsListening(false);
    }
  }, [sourceLang]);

  const toggleListening = () => {
    if (!SpeechRecognition) return alert("Navegador no compatible.");
    if (isListening) {
      recognitionRef.current.stop();
    } else {
      setSourceText(''); 
      recognitionRef.current.start();
      setIsListening(true);
    }
  };

  const handleTranslate = async () => {
    const input = sourceText.trim();
    if (!input) return;
    
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    }

    setIsLoading(true);
    setFetchType(null);
    setDetectedLang(null);

    try {
      // 1. Detección de idioma si es necesario
      let currentSource = sourceLang;
      if (sourceLang === 'auto') {
        const detection = await translateText(input.split(' ')[0], 'auto', targetLang);
        currentSource = detection.detectedSourceLang;
        setDetectedLang(currentSource);
      }

      // 2. Fragmentar el texto (palabras y puntuación)
      // Regex para separar palabras manteniendo espacios y signos
      const tokens = input.match(/[\wáéíóúñ]+|[^\w\s]|\s+/gi) || [];
      
      // Filtrar solo palabras reales para buscar en caché
      // FIX: Added explicit string[] type to prevent 'unknown[]' inference
      const wordsOnly: string[] = Array.from(new Set(tokens.filter(t => /[\wáéíóúñ]+/gi.test(t)).map(w => w.toLowerCase())));
      
      // 3. Buscar palabras en Base Local
      const localCache = await db.findManyCached(wordsOnly, currentSource, targetLang);
      
      // FIX: Added explicit string[] type to prevent 'unknown[]' inference
      const missingWords: string[] = wordsOnly.filter(w => !localCache.has(w));
      let finalParts: string[] = [];
      let usedCloud = false;

      // 4. Traducir palabras faltantes via Gemini
      if (missingWords.length > 0) {
        usedCloud = true;
        // Traducimos las palabras faltantes en bloque para eficiencia
        const missingText = missingWords.join(', ');
        const response = await translateText(missingText, currentSource, targetLang);
        
        // El resultado de Gemini suele venir separado por comas si enviamos comas
        const translatedWords = response.translatedText.split(',').map(w => w.trim());
        
        // Guardar nuevas traducciones en la DB local
        for (let i = 0; i < missingWords.length; i++) {
          const original: string = missingWords[i];
          const translated: string = translatedWords[i] || original;
          localCache.set(original, translated);
          
          await db.saveTranslation({
            sourceText: original,
            translatedText: translated,
            sourceLang: currentSource,
            targetLang: targetLang,
            timestamp: Date.now()
          });
        }
      }

      // 5. Reconstruir el párrafo
      tokens.forEach(token => {
        const lowerToken = token.toLowerCase();
        if (localCache.has(lowerToken)) {
          finalParts.push(localCache.get(lowerToken)!);
        } else {
          finalParts.push(token); // Espacios o puntuación se quedan igual
        }
      });

      const finalResult = finalParts.join('');
      setTranslatedText(finalResult);
      setFetchType(usedCloud ? (localCache.size > missingWords.length ? 'hybrid' : 'cloud') : 'local');

      // Guardar el registro completo del párrafo en el historial
      await db.saveTranslation({
        sourceText: input,
        translatedText: finalResult,
        sourceLang: currentSource,
        targetLang: targetLang,
        timestamp: Date.now()
      });
      
      await loadHistory();
    } catch (error) {
      console.error("Translation error:", error);
      alert("Error en la traducción híbrida.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleClear = () => {
    setSourceText('');
    setTranslatedText('');
    setFetchType(null);
    setDetectedLang(null);
  };

  const handleSpeak = async (text: string, lang: string) => {
    if (!text) return;
    try {
      await speakText(text, lang);
    } catch (error) {
      console.error("Speech error:", error);
    }
  };

  const swapLanguages = () => {
    if (sourceLang === 'auto') {
      setSourceLang(targetLang);
      setTargetLang(detectedLang || 'en');
    } else {
      setSourceLang(targetLang);
      setTargetLang(sourceLang);
    }
    setSourceText(translatedText);
    setTranslatedText(sourceText);
    setDetectedLang(null);
  };

  const getLanguageName = (code: string) => {
    const lang = SUPPORTED_LANGUAGES.find(l => l.code === code);
    return lang ? `${lang.flag} ${lang.name}` : code.toUpperCase();
  };

  if (!isStarted) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md w-full space-y-8 animate-in fade-in zoom-in duration-700">
          <div className="flex flex-col items-center gap-4">
            <div className="bg-blue-600 p-5 rounded-3xl text-white shadow-2xl shadow-blue-200">
              <Languages size={48} />
            </div>
            <div className="space-y-2">
              <h1 className="text-4xl font-extrabold tracking-tight text-slate-900">
                LinguoSync <span className="text-blue-600">AI</span>
              </h1>
              <p className="text-slate-500 font-medium">Traducción Híbrida Inteligente</p>
            </div>
          </div>

          <div className="bg-white p-8 rounded-3xl shadow-xl shadow-slate-200 border border-slate-100 space-y-6">
            <p className="text-slate-600 text-sm leading-relaxed">
              Optimizado para aprender de tus traducciones. Si ya tradujiste una palabra, 
              la recuperaremos de tu base local sin usar internet.
            </p>
            <button 
              onClick={() => setIsStarted(true)}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-4 px-6 rounded-2xl shadow-lg shadow-blue-200 transition-all flex items-center justify-center gap-2 group"
            >
              Comenzar ahora
              <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          <div className="pt-8 space-y-1 text-slate-400">
            <p className="text-xs font-semibold uppercase tracking-widest">Creado por</p>
            <p className="text-sm font-bold text-slate-600">Freddy J. Rodriguez Sierra</p>
            <p className="text-xs font-medium">V.1.0</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 animate-in fade-in duration-500">
      <header className="bg-white border-b sticky top-0 z-10 shadow-sm">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2 cursor-pointer" onClick={() => setIsStarted(false)}>
            <div className="bg-blue-600 p-2 rounded-lg text-white">
              <Languages size={24} />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-800">LinguoSync <span className="text-blue-600">AI</span></h1>
          </div>
          <div className="flex items-center gap-4">
             <span className="text-xs font-medium text-slate-400 uppercase tracking-widest flex items-center gap-1">
               <Sparkles size={12} className="text-amber-400" /> Hybrid Mode Active
             </span>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8 grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white p-4 rounded-xl shadow-sm border flex flex-wrap items-center gap-4">
            <select 
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
              className="flex-1 bg-slate-50 border-none rounded-lg py-2 px-3 text-sm font-medium focus:ring-2 focus:ring-blue-500 outline-none"
            >
              {SUPPORTED_LANGUAGES.map(lang => (
                <option key={lang.code} value={lang.code}>{lang.flag} {lang.name}</option>
              ))}
            </select>
            <button onClick={swapLanguages} className="p-2 hover:bg-slate-100 rounded-full text-slate-500"><ArrowRightLeft size={20} /></button>
            <select 
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="flex-1 bg-slate-50 border-none rounded-lg py-2 px-3 text-sm font-medium focus:ring-2 focus:ring-blue-500 outline-none"
            >
              {SUPPORTED_LANGUAGES.filter(l => l.code !== 'auto').map(lang => (
                <option key={lang.code} value={lang.code}>{lang.flag} {lang.name}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl shadow-sm border overflow-hidden flex flex-col min-h-[300px]">
              <div className="p-4 border-b flex items-center justify-between bg-slate-50/50">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-500 uppercase">Origen</span>
                  {detectedLang && <span className="text-[10px] bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full border border-blue-100">{getLanguageName(detectedLang)}</span>}
                </div>
                <div className="flex gap-1">
                  <button onClick={toggleListening} className={`p-1.5 rounded-lg ${isListening ? 'bg-red-100 text-red-600 animate-pulse' : 'hover:bg-slate-200 text-slate-600'}`}>
                    {isListening ? <MicOff size={18} /> : <Mic size={18} />}
                  </button>
                  <button onClick={() => handleSpeak(sourceText, detectedLang || (sourceLang === 'auto' ? 'en' : sourceLang))} disabled={!sourceText} className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600 disabled:opacity-30"><Volume2 size={18} /></button>
                </div>
              </div>
              <textarea
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                placeholder={isListening ? "Escuchando..." : "Escribe o dicta..."}
                className="flex-1 w-full p-6 text-lg resize-none outline-none text-slate-700 placeholder:text-slate-300"
              />
              <div className="p-4 bg-slate-50/50 flex justify-between items-center">
                <button onClick={handleClear} className="text-slate-500 hover:text-red-600 text-sm font-medium flex items-center gap-1.5 px-3 py-2 rounded-lg hover:bg-red-50"><Eraser size={16} /> Limpiar</button>
                <button 
                  onClick={handleTranslate} 
                  disabled={isLoading || !sourceText.trim()} 
                  className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-xl font-semibold shadow-md flex items-center gap-2"
                >
                  {isLoading ? 'Analizando...' : <>Traducir <Sparkles size={16} /></>}
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-sm border overflow-hidden flex flex-col min-h-[300px]">
              <div className="p-4 border-b flex items-center justify-between bg-slate-50/50">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-500 uppercase">Traducción</span>
                  {fetchType && (
                    <span className={`text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 ${fetchType === 'local' ? 'bg-emerald-100 text-emerald-700' : fetchType === 'hybrid' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'}`}>
                      {fetchType === 'local' ? <Database size={10} /> : fetchType === 'hybrid' ? <Sparkles size={10} /> : <Cloud size={10} />}
                      {fetchType === 'local' ? 'Local' : fetchType === 'hybrid' ? 'Híbrida' : 'Nube'}
                    </span>
                  )}
                </div>
                <div className="flex gap-1">
                  <button onClick={() => navigator.clipboard.writeText(translatedText)} className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600"><Copy size={18} /></button>
                  <button onClick={() => handleSpeak(translatedText, targetLang)} disabled={!translatedText} className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600 disabled:opacity-30"><Volume2 size={18} /></button>
                </div>
              </div>
              <div className="flex-1 w-full p-6 text-lg text-slate-700 leading-relaxed bg-slate-50/20 whitespace-pre-wrap">
                {isLoading ? <div className="animate-pulse space-y-2"><div className="h-4 bg-slate-200 rounded w-3/4"></div><div className="h-4 bg-slate-200 rounded w-1/2"></div></div> : translatedText || <span className="text-slate-300 italic">Resultado aquí...</span>}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-1">
          <div className="bg-white rounded-2xl shadow-sm border overflow-hidden sticky top-24">
            <div className="p-4 border-b flex items-center justify-between bg-slate-50/30">
              <div className="flex items-center gap-2 text-slate-800"><History size={18} className="text-blue-500" /><h2 className="font-bold">Historial</h2></div>
              <button onClick={() => db.clearHistory().then(loadHistory)} className="text-slate-400 hover:text-red-500"><Trash2 size={18} /></button>
            </div>
            <div className="max-h-[500px] overflow-y-auto divide-y">
              {history.map((record) => (
                <div key={record.id} className="p-4 hover:bg-slate-50 cursor-pointer" onClick={() => { setSourceText(record.sourceText); setTranslatedText(record.translatedText); setSourceLang(record.sourceLang); setTargetLang(record.targetLang); setFetchType('local'); }}>
                  <div className="flex justify-between text-[10px] text-slate-400 font-bold uppercase mb-1"><span>{record.sourceLang} → {record.targetLang}</span></div>
                  <p className="text-sm font-medium text-slate-800 line-clamp-1">{record.sourceText}</p>
                  <p className="text-sm text-slate-500 line-clamp-1">{record.translatedText}</p>
                </div>
              ))}
              {history.length === 0 && <div className="p-8 text-center text-slate-400 text-sm">Historial vacío</div>}
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-6xl mx-auto px-4 py-8 text-center text-slate-400 text-sm border-t mt-8 space-y-1">
        <p className="font-semibold uppercase tracking-wider text-[10px]">Creado por</p>
        <p className="text-slate-600 font-bold">Freddy J. Rodriguez Sierra</p>
        <p>V.1.0 • Motor de Traducción Híbrido</p>
      </footer>
    </div>
  );
};

export default App;
