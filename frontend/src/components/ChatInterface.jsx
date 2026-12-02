import React, { useState, useEffect, useRef } from 'react';
import { getChatHistory, streamVedaChat, generateToolStream, replaceChatHistory, generateQuizQuestion, fetchProactiveQuestion, updateConceptMastery, fetchTtsAudio } from '../api';
import { Send, ScrollText, FileQuestion, Pencil, Sparkles, Menu, X, Volume2, Square, Loader2 } from 'lucide-react';

const TypewriterMessage = ({ content, isLast, loading, formatMessage }) => {
  const [displayed, setDisplayed] = useState(content);

  useEffect(() => {
    if (!isLast || !loading) {
      setDisplayed(content);
      return;
    }
    if (content.length > displayed.length) {
      const timeout = setTimeout(() => {
        setDisplayed(content.slice(0, displayed.length + 2));
      }, 15); 
      return () => clearTimeout(timeout);
    }
  }, [content, displayed, isLast, loading]);

  return (
    <>
      {formatMessage(displayed)}
      {isLast && loading && <span className="cursor-blink"></span>}
    </>
  );
};

export default function ChatInterface({ userEmail, activeSubject, isMobile, onOpenSidebar, chatColor, language }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  
  const [isQuizOpen, setIsQuizOpen] = useState(false);
  const [quizData, setQuizData] = useState(null);
  const [quizLoading, setQuizLoading] = useState(false);
  const [selectedOption, setSelectedOption] = useState(null);

  const [editingIndex, setEditingIndex] = useState(null);
  const [editValue, setEditValue] = useState('');

  // TTS Playback States
  const [playingIndex, setPlayingIndex] = useState(null);
  const [ttsLoadingIndex, setTtsLoadingIndex] = useState(null);
  const audioRef = useRef(null);
  const audioCacheRef = useRef({});

  const messagesEndRef = useRef(null);
  const readingBufferRef = useRef(null);
  
  const [proactiveCache, setProactiveCache] = useState(null);
  const [messageCountSinceCheckIn, setMessageCountSinceCheckIn] = useState(0);
  const [lastQuizTime, setLastQuizTime] = useState(Date.now());

  const storageKey = userEmail && activeSubject ? `veda_proactive_${userEmail}_${activeSubject}` : null;

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setPlayingIndex(null);
    setTtsLoadingIndex(null);
  };

  const handleToggleSpeech = async (index, text) => {
    if (playingIndex === index) {
      stopAudio();
      return;
    }

    stopAudio();
    const cacheKey = `${language}_${index}_${text.slice(0, 40)}`;

    try {
      let audioUrl = audioCacheRef.current[cacheKey];
      if (!audioUrl) {
        setTtsLoadingIndex(index);
        audioUrl = await fetchTtsAudio(text, language);
        audioCacheRef.current[cacheKey] = audioUrl;
      }

      const audio = new Audio(audioUrl);
      audioRef.current = audio;
      setTtsLoadingIndex(null);
      setPlayingIndex(index);

      audio.onended = () => {
        setPlayingIndex(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingIndex(null);
        audioRef.current = null;
      };

      await audio.play();
    } catch (err) {
      console.error("TTS playback error:", err);
      stopAudio();
    }
  };

  const clearReadingBuffer = () => {
    if (readingBufferRef.current) {
      clearTimeout(readingBufferRef.current);
      readingBufferRef.current = null;
    }
  };

  useEffect(() => {
    clearReadingBuffer();
    stopAudio();
    if (activeSubject && userEmail) {
      getChatHistory(userEmail, activeSubject).then(setMessages);
      closeQuiz(); 
      setEditingIndex(null);

      try {
        const saved = sessionStorage.getItem(storageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          setProactiveCache(parsed.proactiveCache || null);
          setMessageCountSinceCheckIn(parsed.messageCountSinceCheckIn || 0);
          setLastQuizTime(parsed.lastQuizTime || Date.now());
        } else {
          setProactiveCache(null);
          setMessageCountSinceCheckIn(0);
          setLastQuizTime(Date.now());
        }
      } catch {
        setProactiveCache(null);
        setMessageCountSinceCheckIn(0);
        setLastQuizTime(Date.now());
      }
    }
    return () => {
      clearReadingBuffer();
      stopAudio();
    };
  }, [activeSubject, userEmail]);

  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({
        proactiveCache,
        messageCountSinceCheckIn,
        lastQuizTime
      }));
    } catch (e) {
      console.warn("sessionStorage sync skipped:", e);
    }
  }, [storageKey, proactiveCache, messageCountSinceCheckIn, lastQuizTime]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages, loading]);

  const formatMessage = (text) => {
    if (!text) return null;
    let cleanText = text;
    if (cleanText.startsWith('{"result":"')) {
      cleanText = cleanText.replace(/^{"result":"/, '').replace(/"}$/, '').replace(/\\n/g, '\n').replace(/\\"/g, '"');       
    }
    const parts = cleanText.split(/(\*\*.*?\*\*)/g);
    return parts.map((part, index) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return <strong key={index} style={{ fontWeight: '700', color: 'inherit' }}>{part.slice(2, -2)}</strong>;
      }
      return <span key={index}>{part}</span>;
    });
  };

  const handleSend = async (overrideText = null) => {
    const userQ = overrideText || input;
    if (!userQ.trim() || !activeSubject) return;
    
    clearReadingBuffer();
    stopAudio();
    if (!overrideText) setInput('');

    setMessages((prev) => [...prev, { role: 'user', content: userQ }, { role: 'assistant', content: '' }]);
    setLoading(true);

    try {
      await streamVedaChat(userEmail, activeSubject, userQ, (chunk) => {
        setMessages((prev) => {
          const last = { ...prev[prev.length - 1] };
          last.content += chunk;
          return [...prev.slice(0, -1), last];
        });
      }, language);
      
      const nextCount = messageCountSinceCheckIn + 1;
      setMessageCountSinceCheckIn(nextCount);

      if (nextCount === 2 && !proactiveCache) {
        const recentContext = [...messages, { role: 'user', content: userQ }].slice(-4);
        fetchProactiveQuestion(userEmail, activeSubject, language, recentContext)
          .then(data => { if (data.status === 'success') setProactiveCache(data); })
          .catch(err => console.log("Background pre-fetch idle:", err));
      }

      const minutesSinceLastQuiz = (Date.now() - lastQuizTime) / 1000 / 60;

      if (proactiveCache && nextCount >= 3 && minutesSinceLastQuiz >= 3) {
        const queuedQuestion = proactiveCache;
        clearReadingBuffer();
        readingBufferRef.current = setTimeout(() => {
          setQuizData(queuedQuestion);
          setSelectedOption(null);
          setIsQuizOpen(true);
          
          setLastQuizTime(Date.now());
          setProactiveCache(null);
          setMessageCountSinceCheckIn(0);
          readingBufferRef.current = null;
        }, 10000);
      }
    } catch (error) {
      setMessages((prev) => {
        const last = { ...prev[prev.length - 1] };
        last.content = "*(System Note: I cannot connect to the server right now.)*";
        return [...prev.slice(0, -1), last];
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSaveEdit = async (index) => {
    const newText = editValue.trim();
    if (!newText) return;

    setEditingIndex(null);
    setLoading(true);

    const retainedHistory = messages.slice(0, index);

    try {
      await replaceChatHistory(userEmail, activeSubject, retainedHistory);
      setMessages(retainedHistory);
      await handleSend(newText);
    } catch (err) {
      alert("Failed to edit message. Please check your connection.");
      setLoading(false);
    }
  };

  const fetchNewQuizQuestion = async () => {
    setQuizLoading(true);
    setSelectedOption(null);
    try {
      const data = await generateQuizQuestion(userEmail, activeSubject, language);
      setQuizData(data);
    } catch (error) {
      console.error(error);
      setQuizData(null);
    } finally {
      setQuizLoading(false);
    }
  };

  const openQuiz = () => {
    clearReadingBuffer();
    stopAudio();
    setIsQuizOpen(true);
    if (proactiveCache) {
      setQuizData(proactiveCache);
      setProactiveCache(null);
      setMessageCountSinceCheckIn(0);
      setLastQuizTime(Date.now());
    } else if (!quizData) {
      fetchNewQuizQuestion();
    }
  };

  const closeQuiz = () => {
    setIsQuizOpen(false);
    setQuizData(null);
    setSelectedOption(null);
  };

  const handleDeferQuiz = () => {
    if (quizData && !selectedOption) {
      setProactiveCache(quizData);
      setMessageCountSinceCheckIn(0);
      setLastQuizTime(Date.now());
    }
    closeQuiz();
  };

  const handleTool = async (toolType) => {
    if (toolType === 'quiz') {
      openQuiz();
      return;
    }
    
    clearReadingBuffer();
    stopAudio();
    setLoading(true);
    setMessages((prev) => [...prev, { role: 'user', content: "Please generate a summary study guide." }, { role: 'assistant', content: '' }]);
    
    try {
      await generateToolStream(userEmail, activeSubject, toolType, (fullText) => {
        setMessages((prev) => {
          const last = { ...prev[prev.length - 1] };
          last.content = fullText;
          return [...prev.slice(0, -1), last];
        });
      }, language);
    } catch (error) {
      setMessages((prev) => {
        const last = { ...prev[prev.length - 1] };
        last.content = "*(System Note: Connection error.)*";
        return [...prev.slice(0, -1), last];
      });
    } finally {
      setLoading(false);
    }
  };

  if (!activeSubject) {
    return (
      <div style={{ "--primary": chatColor, flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--bg-dark)' }}>
        {isMobile && (
          <div style={{ flexShrink: 0, padding: '1rem', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
            <button onClick={onOpenSidebar} style={{ background: 'transparent', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <Menu size={24} /> <span style={{ fontWeight: '600' }}>Menu</span>
            </button>
          </div>
        )}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
          Select or create a workspace in the sidebar to begin.
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', "--primary": chatColor, flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--bg-dark)' }}>
      
      {isQuizOpen && (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: 'var(--bg-panel)', width: '100%', maxWidth: '600px', borderRadius: '12px', border: `1px solid var(--border)`, padding: '2rem', display: 'flex', flexDirection: 'column', gap: '1.5rem', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)' }}>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                <h3 style={{ color: 'var(--text-main)', fontSize: '1.25rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Sparkles color={chatColor} size={20} /> Quick Check from Veda
                </h3>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  You've been studying for a while. Let's do a quick memory check!
                </span>
              </div>
              <button onClick={handleDeferQuiz} style={{ background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9rem', padding: '0.5rem', borderRadius: '8px', border: '1px solid transparent' }} onMouseOver={(e) => e.currentTarget.style.border = '1px solid var(--border)'} onMouseOut={(e) => e.currentTarget.style.border = '1px solid transparent'}>
                {selectedOption ? 'Close' : 'Later'} <X size={16} />
              </button>
            </div>

            {quizLoading ? (
              <div style={{ padding: '3rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>
                 <span className="cursor-blink" style={{ display: 'inline-block', width: '12px', height: '12px', backgroundColor: chatColor, borderRadius: '50%' }}></span>
                 <p style={{ marginTop: '1rem' }}>Generating a unique question...</p>
              </div>
            ) : quizData ? (
              <>
                <p style={{ color: 'var(--text-main)', fontSize: '1.1rem', lineHeight: '1.5' }}>
                  {quizData.question}
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {quizData.options.map((opt, idx) => {
                    let isCorrectAnswer = opt === quizData.correct_answer;
                    let showCorrect = selectedOption && isCorrectAnswer;
                    let showWrong = selectedOption && (selectedOption === opt) && !isCorrectAnswer;

                    let bgColor = chatColor; 
                    let borderColor = chatColor;
                    let fontColor = '#ffffff';

                    if (selectedOption) {
                      if (showCorrect) {
                        bgColor = 'rgba(16, 185, 129, 0.2)'; 
                        borderColor = '#10b981';
                        fontColor = '#10b981';
                      } else if (showWrong) {
                        bgColor = 'rgba(239, 68, 68, 0.2)'; 
                        borderColor = '#ef4444';
                        fontColor = '#ef4444';
                      } else {
                        bgColor = 'rgba(255, 255, 255, 0.03)';
                        borderColor = 'var(--border)';
                        fontColor = 'var(--text-muted)';
                      }
                    }

                    return (
                      <button
                        key={idx}
                        onClick={() => {
                          setSelectedOption(opt);
                          if (quizData.concept_id) {
                            const isCorrect = (opt === quizData.correct_answer);
                            updateConceptMastery(quizData.concept_id, isCorrect, userEmail, activeSubject, quizData.question);
                          }
                        }}
                        disabled={!!selectedOption}
                        style={{
                          padding: '1rem',
                          background: bgColor,
                          border: `1px solid ${borderColor}`,
                          borderRadius: '8px',
                          color: fontColor,
                          textAlign: 'left',
                          transition: 'all 0.2s',
                          cursor: selectedOption ? 'default' : 'pointer',
                          fontWeight: '500'
                        }}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>

                {selectedOption && (
                  <div style={{ marginTop: '1rem', padding: '1rem', borderRadius: '8px', background: selectedOption === quizData.correct_answer ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)', border: `1px solid ${selectedOption === quizData.correct_answer ? '#10b981' : '#ef4444'}` }}>
                    <p style={{ color: selectedOption === quizData.correct_answer ? '#10b981' : '#ef4444', fontWeight: '600' }}>
                      {selectedOption === quizData.correct_answer ? "✨ Correct!" : `❌ Incorrect. The correct answer is: ${quizData.correct_answer}`}
                    </p>
                  </div>
                )}

                {selectedOption && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                    <button onClick={fetchNewQuizQuestion} className="btn-primary" style={{ backgroundColor: chatColor, borderColor: chatColor, color: '#fff', padding: '0.75rem 1.5rem', borderRadius: '8px', cursor: 'pointer' }}>
                      Next Question
                    </button>
                  </div>
                )}
              </>
            ) : (
               <div style={{ color: '#ef4444', textAlign: 'center', padding: '2rem 0' }}>Failed to generate a question based on current notes.</div>
            )}
          </div>
        </div>
      )}

      <div style={{ flexShrink: 0, padding: isMobile ? '1rem' : '1rem 2rem', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-panel)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {isMobile && (
            <button onClick={onOpenSidebar} style={{ background: 'transparent', color: 'var(--text-main)', padding: '0.25rem', cursor: 'pointer' }}>
              <Menu size={24} />
            </button>
          )}
          <h2 style={{ fontSize: '1.1rem', fontWeight: '600', color: 'var(--text-main)' }}>{activeSubject}</h2>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button onClick={() => handleTool('quiz')} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}>
            <FileQuestion size={16}/> {!isMobile && "Quiz Me"}
          </button>
          <button onClick={() => handleTool('summary')} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}>
            <ScrollText size={16}/> {!isMobile && "Study Guide"}
          </button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, padding: isMobile ? '1rem' : '2rem', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        {messages.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)', gap: '1.5rem', marginTop: '5vh' }}>
            <div style={{ background: 'rgba(99, 102, 241, 0.1)', padding: '1.5rem', borderRadius: '50%', border: '1px solid rgba(99, 102, 241, 0.2)' }}>
              <Sparkles size={48} color="var(--primary)" />
            </div>
            <div style={{ textAlign: 'center' }}>
              <h2 style={{ color: 'var(--text-main)', fontSize: '1.75rem', fontWeight: '700', marginBottom: '0.5rem' }}>Project Veda</h2>
              <p style={{ color: 'var(--primary)', fontWeight: '500', letterSpacing: '1px', textTransform: 'uppercase', fontSize: '0.8rem' }}>Your Context-Aware AI Tutor</p>
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
            {m.role === 'user' ? (
              editingIndex === i ? (
                <div style={{ width: '100%', maxWidth: '80%', background: 'var(--bg-panel)', padding: '1rem', borderRadius: '12px', border: '1px solid var(--border)' }}>
                  <textarea 
                    value={editValue} 
                    onChange={(e) => setEditValue(e.target.value)}
                    style={{ width: '100%', background: 'var(--bg-dark)', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.75rem', borderRadius: '8px', minHeight: '80px', resize: 'vertical', marginBottom: '0.5rem', outline: 'none' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                    <button onClick={() => setEditingIndex(null)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.4rem 0.8rem', cursor: 'pointer' }}>Cancel</button>
                    <button onClick={() => handleSaveEdit(i)} className="btn-primary" style={{ padding: '0.4rem 0.8rem', backgroundColor: chatColor, borderColor: chatColor, color: '#ffffff', cursor: 'pointer' }}>Save & Submit</button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem', maxWidth: '80%' }}>
                  <div className="chat-bubble chat-user" style={{ backgroundColor: chatColor, color: '#ffffff' }}>
                    {formatMessage(m.content)}
                  </div>
                  <button 
                    onClick={() => { setEditingIndex(i); setEditValue(m.content); }} 
                    style={{ background: 'transparent', color: 'var(--text-muted)', fontSize: '0.75rem', padding: '0', display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}
                  >
                    <Pencil size={12} /> Edit
                  </button>
                </div>
              )
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.35rem', maxWidth: '80%' }}>
                <div className="chat-bubble chat-veda" style={{ maxWidth: '100%' }}>
                  <TypewriterMessage 
                    content={m.content} 
                    isLast={i === messages.length - 1} 
                    loading={loading} 
                    formatMessage={formatMessage} 
                  />
                </div>
                {m.content && !(i === messages.length - 1 && loading) && (
                  <button
                    onClick={() => handleToggleSpeech(i, m.content)}
                    disabled={ttsLoadingIndex === i}
                    title={playingIndex === i ? "Stop reading" : "Read aloud"}
                    style={{
                      background: 'transparent',
                      color: playingIndex === i ? chatColor : 'var(--text-muted)',
                      fontSize: '0.75rem',
                      padding: '0.15rem 0.25rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      cursor: 'pointer'
                    }}
                  >
                    {ttsLoadingIndex === i ? (
                      <>
                        <Loader2 size={13} /> Loading audio...
                      </>
                    ) : playingIndex === i ? (
                      <>
                        <Square size={12} /> Stop
                      </>
                    ) : (
                      <>
                        <Volume2 size={14} /> Listen
                      </>
                    )}
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      <div style={{ flexShrink: 0, padding: isMobile ? '1rem' : '1.5rem 2rem', borderTop: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
        <div style={{ display: 'flex', gap: '0.5rem', maxWidth: '800px', margin: '0 auto' }}>
          <input 
            style={{ flex: 1, padding: '1rem 1.25rem', fontSize: '1rem', background: 'var(--bg-dark)', color: 'var(--text-main)', border: '1px solid var(--border)', borderRadius: '8px', outline: 'none' }} 
            value={input} 
            onChange={(e) => {
              setInput(e.target.value);
              clearReadingBuffer();
            }} 
            onKeyDown={(e) => e.key === 'Enter' && handleSend()}
            placeholder={`Ask Veda...`}
            disabled={loading}
          />
          <button onClick={() => handleSend()} disabled={loading || !input.trim()} className="btn-primary" style={{ padding: isMobile ? '0 1rem' : '0 1.25rem', backgroundColor: chatColor, borderColor: chatColor, color: '#ffffff', cursor: 'pointer' }}>
            <Send size={20} />
          </button>
        </div>
      </div>
    </div>
  );
}