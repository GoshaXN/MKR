import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../types/api';

interface ProtectedRouteProps {
  allowedRoles?: UserRole[];
  requireCompleteProfile?: boolean;
  children: React.ReactNode;
}

export function isProfileComplete(user: {
  role: UserRole;
  full_name: string | null;
  student_profile: { group_name: string | null } | null;
  profile_complete?: boolean;
}): boolean {
  if (user.role !== 'STUDENT') return true;
  if (typeof user.profile_complete === 'boolean') return user.profile_complete;
  return Boolean(user.full_name?.trim() && user.student_profile?.group_name?.trim());
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  allowedRoles,
  requireCompleteProfile = false,
  children,
}) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface text-sm text-slate-500">
        Загрузка...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    const fallback =
      user.role === 'STUDENT'
        ? '/student'
        : user.role === 'EMPLOYEE'
          ? '/employee'
          : '/admin';
    return <Navigate to={fallback} replace />;
  }

  if (requireCompleteProfile && !isProfileComplete(user)) {
    return <Navigate to="/profile?incomplete=1" replace />;
  }

  return <>{children}</>;
};
