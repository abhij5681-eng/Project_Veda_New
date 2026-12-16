import React, { useState, useEffect, useCallback } from 'react';
import Auth from './components/Auth';
import Sidebar from './components/Sidebar';
import ChatInterface from './components/ChatInterface';
import Settings from './components/Settings';
import SharedWorkspaceView from './components/SharedWorkspaceView';
import {
  getInventory,
  getUserPreferences,
  updateUserPreferences,
  cloneSharedWorkspace,
  getAuthToken,
  clearAuthToken
} from './api';
import SessionGuardian from './components/SessionGuardian';

const DEFAULT_PREFS = {
  theme: 'dark',
  chatColor: '#3b82f6',
  workspaceColor: '#10b981',
  language: 'English',
  displayName: ''
};

const getSavedPref = (email, key, fallback) => {
  if (!email) return fallback;
  const val = localStorage.getItem(`veda_${email}_${key}`);
  return val !== null ? val : fallback;
};

const getValidInitialUser = () => {
  const savedUser = localStorage.getItem('veda_user');
  const token = getAuthToken();
  if (savedUser && !token) {
    localStorage.removeItem('veda_user');
    return null;
  }
  return savedUser || null;
};

export default function App() {
  const [shareToken, setShareToken] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('share') || null;
  });

  const initialUser = getValidInitialUser();
  const [userEmail, setUserEmail] = useState(initialUser);
  const [inventory, setInventory] = useState({});
  const [activeSubject, setActiveSubject] = useState(null);
  const [isWakingBackend, setIsWakingBackend] = useState(false);

  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentView, setCurrentView] = useState('chat');

  const [theme, setTheme] = useState(() => getSavedPref(initialUser, 'theme', DEFAULT_PREFS.theme));
  const [chatColor, setChatColor] = useState(() => getSavedPref(initialUser, 'chat_color', DEFAULT_PREFS.chatColor));
  const [workspaceColor, setWorkspaceColor] = useState(() => getSavedPref(initialUser, 'workspace_color', DEFAULT_PREFS.workspaceColor));
  const [language, setLanguage] = useState(() => getSavedPref(initialUser, 'language', DEFAULT_PREFS.language));
  const [displayName, setDisplayName] = useState(() => getSavedPref(initialUser, 'display_name', DEFAULT_PREFS.displayName));

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleLogout = useCallback(() => {
    clearAuthToken();
    setUserEmail(null);
    setActiveSubject(null);
    setInventory({});
    setIsWakingBackend(false);
    setCurrentView('chat');
    setTheme(DEFAULT_PREFS.theme);
    setChatColor(DEFAULT_PREFS.chatColor);
    setWorkspaceColor(DEFAULT_PREFS.workspaceColor);
    setLanguage(DEFAULT_PREFS.language);
    setDisplayName(DEFAULT_PREFS.displayName);
    localStorage.removeItem('veda_user');
    localStorage.removeItem('veda_theme');
  }, []);

  useEffect(() => {
    const onAuthExpired = () => handleLogout();
    window.addEventListener('veda-auth-expired', onAuthExpired);
    return () => window.removeEventListener('veda-auth-expired', onAuthExpired);
  }, [handleLogout]);

  const clearShareUrlParam = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('share');
    window.history.replaceState({}, '', url.toString());
    setShareToken(null);
  };

  const refreshInventoryForUser = async (targetEmail = userEmail) => {
    if (!targetEmail) return;
    try {
      const data = await getInventory(targetEmail, setIsWakingBackend);
      setInventory(data);
    } catch (err) {
      console.error("Failed to load inventory", err);
    }
  };

  useEffect(() => {
    if (userEmail) {
      setCurrentView('chat');
      setTheme(getSavedPref(userEmail, 'theme', DEFAULT_PREFS.theme));
      setChatColor(getSavedPref(userEmail, 'chat_color', DEFAULT_PREFS.chatColor));
      setWorkspaceColor(getSavedPref(userEmail, 'workspace_color', DEFAULT_PREFS.workspaceColor));
      setLanguage(getSavedPref(userEmail, 'language', DEFAULT_PREFS.language));
      setDisplayName(getSavedPref(userEmail, 'display_name', DEFAULT_PREFS.displayName));

      refreshInventoryForUser(userEmail);
      loadCloudPreferences(userEmail);
    } else {
      setCurrentView('chat');
      setTheme(DEFAULT_PREFS.theme);
      setChatColor(DEFAULT_PREFS.chatColor);
      setWorkspaceColor(DEFAULT_PREFS.workspaceColor);
      setLanguage(DEFAULT_PREFS.language);
      setDisplayName(DEFAULT_PREFS.displayName);
    }
  }, [userEmail]);

  const handleForceLogout = () => {
    handleLogout();
    console.log("User force-logged out due to inactivity.");
  };

  const loadCloudPreferences = async (email) => {
    try {
      const prefs = await getUserPreferences(email);
      const resolvedTheme = prefs?.theme || DEFAULT_PREFS.theme;
      const resolvedChatColor = prefs?.chat_color || DEFAULT_PREFS.chatColor;
      const resolvedWorkspaceColor = prefs?.workspace_color || DEFAULT_PREFS.workspaceColor;
      const resolvedLanguage = prefs?.language || DEFAULT_PREFS.language;
      const resolvedDisplayName = prefs?.display_name || DEFAULT_PREFS.displayName;

      setTheme(resolvedTheme);
      setChatColor(resolvedChatColor);
      setWorkspaceColor(resolvedWorkspaceColor);
      setLanguage(resolvedLanguage);
      setDisplayName(resolvedDisplayName);

      localStorage.setItem(`veda_${email}_theme`, resolvedTheme);
      localStorage.setItem(`veda_${email}_chat_color`, resolvedChatColor);
      localStorage.setItem(`veda_${email}_workspace_color`, resolvedWorkspaceColor);
      localStorage.setItem(`veda_${email}_language`, resolvedLanguage);
      localStorage.setItem(`veda_${email}_display_name`, resolvedDisplayName);
    } catch (error) {
      console.error("Failed to load cloud preferences", error);
    }
  };

  const handleLoginSuccess = async (email) => {
    localStorage.setItem('veda_user', email);
    setCurrentView('chat');
    setUserEmail(email);

    const pendingToken = sessionStorage.getItem('veda_pending_share_clone');
    if (pendingToken) {
      sessionStorage.removeItem('veda_pending_share_clone');
      try {
        const res = await cloneSharedWorkspace(pendingToken, email);
        await refreshInventoryForUser(email);
        if (res?.subject) {
          setActiveSubject(res.subject);
        }
      } catch (err) {
        console.error("Pending share clone failed:", err);
      }
    }
  };

  const handleSaveToMyVeda = async (token) => {
    if (!userEmail) {
      sessionStorage.setItem('veda_pending_share_clone', token);
      clearShareUrlParam();
      return;
    }

    const res = await cloneSharedWorkspace(token, userEmail);
    await refreshInventoryForUser(userEmail);
    clearShareUrlParam();
    if (res?.subject) {
      setActiveSubject(res.subject);
    }
  };

  const toggleTheme = async () => {
    const newTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(newTheme);
    if (userEmail) {
      localStorage.setItem(`veda_${userEmail}_theme`, newTheme);
    }
    try {
      await updateUserPreferences(userEmail, { chat_color: chatColor, language, theme: newTheme, workspace_color: workspaceColor, display_name: displayName });
    } catch (e) {}
  };

  const handleChatColorChange = async (color) => {
    setChatColor(color);
    if (userEmail) {
      localStorage.setItem(`veda_${userEmail}_chat_color`, color);
    }
    try {
      await updateUserPreferences(userEmail, { chat_color: color, language, theme, workspace_color: workspaceColor, display_name: displayName });
    } catch (error) {
      console.error("Failed to save color preference", error);
    }
  };

  const handleWorkspaceColorChange = async (color) => {
    setWorkspaceColor(color);
    if (userEmail) {
      localStorage.setItem(`veda_${userEmail}_workspace_color`, color);
    }
    try {
      await updateUserPreferences(userEmail, { chat_color: chatColor, language, theme, workspace_color: color, display_name: displayName });
    } catch (error) {
      console.error(error);
    }
  };

  const handleLanguageChange = async (newLang) => {
    setLanguage(newLang);
    if (userEmail) {
      localStorage.setItem(`veda_${userEmail}_language`, newLang);
    }
    try {
      await updateUserPreferences(userEmail, { chat_color: chatColor, language: newLang, theme, workspace_color: workspaceColor, display_name: displayName });
    } catch (error) {
      console.error("Failed to save language preference", error);
    }
  };

  const handleDisplayNameChange = async (newName) => {
    const cleaned = (newName || '').trim().slice(0, 60);
    setDisplayName(cleaned);
    if (userEmail) {
      localStorage.setItem(`veda_${userEmail}_display_name`, cleaned);
    }
    await updateUserPreferences(userEmail, {
      chat_color: chatColor,
      language,
      theme,
      workspace_color: workspaceColor,
      display_name: cleaned
    });
  };

  if (shareToken) {
    return (
      <div className={theme === 'light' ? 'light-mode' : ''} style={{ backgroundColor: 'var(--bg-dark)', color: 'var(--text-main)', minHeight: '100vh' }}>
        <SharedWorkspaceView
          shareToken={shareToken}
          userEmail={userEmail}
          onSaveToMyVeda={handleSaveToMyVeda}
          onExitShare={clearShareUrlParam}
        />
      </div>
    );
  }

  if (!userEmail) {
    return (
      <div className={theme === 'light' ? 'light-mode' : ''} style={{ backgroundColor: 'var(--bg-dark)', color: 'var(--text-main)', minHeight: '100vh' }}>
        <Auth onLoginSuccess={handleLoginSuccess} />
      </div>
    );
  }

  return (
    <div className={theme === 'light' ? 'light-mode' : ''} style={{ display: 'flex', height: '100dvh', width: '100vw', overflow: 'hidden', position: 'fixed', top: 0, left: 0, backgroundColor: 'var(--bg-dark)', color: 'var(--text-main)' }}>

      {userEmail && <SessionGuardian onForceLogout={handleForceLogout} />}

      {isMobile && sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.6)', zIndex: 10, backdropFilter: 'blur(2px)' }}
        />
      )}

      <div style={{
        position: isMobile ? 'absolute' : 'relative',
        left: isMobile ? (sidebarOpen ? '0' : '-280px') : '0',
        transition: 'left 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        zIndex: 20,
        height: '100%'
      }}>
        <Sidebar
          userEmail={userEmail}
          displayName={displayName}
          inventory={inventory}
          activeSubject={activeSubject}
          setActiveSubject={(sub) => {
            setActiveSubject(sub);
            setCurrentView('chat');
            if (isMobile) setSidebarOpen(false);
          }}
          refreshInventory={() => refreshInventoryForUser(userEmail)}
          onLogout={handleLogout}
          isMobile={isMobile}
          onClose={() => setSidebarOpen(false)}
          onOpenSettings={() => { setCurrentView('settings'); if (isMobile) setSidebarOpen(false); }}
          workspaceColor={workspaceColor}
          isWakingBackend={isWakingBackend}
        />
      </div>

      <div style={{ flex: 1, height: '100%', minHeight: 0, width: isMobile ? '100%' : 'calc(100% - 280px)', display: 'flex', flexDirection: 'column' }}>
        {currentView === 'settings' ? (
          <Settings
            userEmail={userEmail}
            displayName={displayName}
            onDisplayNameChange={handleDisplayNameChange}
            theme={theme} toggleTheme={toggleTheme}
            chatColor={chatColor} onChatColorChange={handleChatColorChange}
            workspaceColor={workspaceColor} onWorkspaceColorChange={handleWorkspaceColorChange}
            language={language} onLanguageChange={handleLanguageChange}
            onBack={() => setCurrentView('chat')}
            isMobile={isMobile}
          />
        ) : (
          <ChatInterface
            userEmail={userEmail}
            activeSubject={activeSubject}
            isMobile={isMobile}
            onOpenSidebar={() => setSidebarOpen(true)}
            chatColor={chatColor}
            language={language}
            onKnowledgeUpdated={() => refreshInventoryForUser(userEmail)}
          />
        )}
      </div>
    </div>
  );
}