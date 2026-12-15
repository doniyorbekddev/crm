import type { PersonRef } from './lead';

export type WeekDay = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY' | 'SUNDAY';
export type GroupStatus = 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';

export interface GroupItem {
  id: string;
  name: string;
  room: string | null;
  /** Xona kartochkasi (yangi model); `room` — eski matnli maydon */
  roomRef: { id: string; name: string; capacity: number } | null;
  /** "2026-10-01" — vaqtsiz sana */
  startDate: string;
  endDate: string | null;
  scheduleDays: WeekDay[];
  startTime: string;
  endTime: string;
  capacity: number;
  studentCount: number;
  freeSeats: number;
  status: GroupStatus;
  createdAt: string;
  course: { id: string; name: string };
  teacher: PersonRef | null;
}

export interface GroupListParams {
  page: number;
  limit: number;
  search?: string;
  courseId?: string;
  teacherId?: string;
  status?: GroupStatus;
  sortBy?: 'name' | 'startDate' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
}

export interface GroupPayload {
  name: string;
  courseId: string;
  teacherId?: string;
  room?: string;
  roomId?: string;
  /** To‘qnashuvga qaramay saqlash (qo‘shma dars) */
  allowConflict?: boolean;
  startDate: string;
  endDate?: string;
  scheduleDays: WeekDay[];
  startTime: string;
  endTime: string;
  capacity: number;
  status: GroupStatus;
}

export interface GroupFormLookups {
  courses: Array<{ id: string; name: string }>;
  teachers: Array<{ id: string; firstName: string; lastName: string; roleName: string }>;
}

/** Guruh o'qituvchisi davri (`GET /groups/:id/teacher-history`) */
export interface GroupTeacherPeriod {
  id: string;
  teacher: { id: string; firstName: string; lastName: string } | null;
  startedAt: string;
  /** Bo'sh — hozirgi o'qituvchi */
  endedAt: string | null;
  changedBy: { id: string; firstName: string; lastName: string } | null;
}

/** Minimal hajmdan kichik guruh va birlashtirish tavsiyasi (CRM 5.0, 4-bosqich) */
export interface MergeGroup {
  id: string;
  name: string;
  courseId: string;
  courseName: string;
  teacherId: string | null;
  teacherName: string | null;
  roomName: string | null;
  scheduleDays: WeekDay[];
  startTime: string;
  endTime: string;
  activeStudents: number;
  totalStudents: number;
  capacity: number;
  seatLimit: number;
  minSize: number;
}

export interface MergeSuggestion {
  target: MergeGroup;
  combinedActive: number;
  combinedTotal: number;
  sameDays: boolean;
  sharedDays: number;
  timeDiffMinutes: number;
  sameTeacher: boolean;
  reachesMin: boolean;
}

export interface MergeSuggestions {
  activeGroups: number;
  emptyGroups: number;
  smallGroups: Array<{ group: MergeGroup; shortBy: number; suggestions: MergeSuggestion[] }>;
}
