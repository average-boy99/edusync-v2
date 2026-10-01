import { useState, useEffect } from 'react';
import { UserProfile, InternalGrade, Course } from '../types';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot, getDocs, doc, setDoc } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { Trophy, Target, Check, CalendarDays, Loader2, Users } from 'lucide-react';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitutionConfig } from '../lib/institutionConfig';

interface ExamsProps {
  profile: UserProfile | null;
}

export default function Exams({ profile }: ExamsProps) {
  const config = useInstitutionConfig();
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<string>('');
  const [students, setStudents] = useState<UserProfile[]>([]);
  
  const [internalGrade, setInternalGrade] = useState<InternalGrade | null>(null);
  
  // Teacher Batch Event Attendance State
  // Storing set array instead of true Set obj for cleaner react sync
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [endDate, setEndDate] = useState(new Date().toISOString().split('T')[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isTeacher = profile?.role === 'teacher' || profile?.role === 'admin';

  useEffect(() => {
    let q;
    if (profile?.role === 'admin') {
      q = query(collection(db, 'courses'));
    } else if (profile?.role === 'teacher') {
      q = query(collection(db, 'courses'), where('teacherId', '==', profile?.uid));
    } else {
      // For students, only show courses they are enrolled in
      if (profile?.courses && profile.courses.length > 0) {
        q = query(collection(db, 'courses'), where('id', 'in', profile.courses));
      } else {
        setCourses([]);
        return;
      }
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const courseList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Course));
      setCourses(courseList);
      if (courseList.length > 0 && !selectedCourse) setSelectedCourse(courseList[0].id);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'courses');
    });
    return () => unsubscribe();
  }, [profile]);

  useEffect(() => {
    if (!selectedCourse) return;

    // Reset targeted students when switching courses
    setSelectedStudents([]);

    // Teacher specific fetches
    if (isTeacher) {
      const fetchStudents = async () => {
        const q = query(
          collection(db, 'users'), 
          where('role', '==', 'student'),
          where('courses', 'array-contains', selectedCourse)
        );
        const snapshot = await getDocs(q);
        setStudents(snapshot.docs.map(doc => ({ uid: doc.id, ...doc.data() } as UserProfile)));
      };
      fetchStudents();
    } else {
      // Student specific fetches (Read-Only)
      const qGrade = query(
        collection(db, 'internalGrades'), 
        where('courseId', '==', selectedCourse),
        where('studentId', '==', profile?.uid)
      );

      const unsubGrade = onSnapshot(qGrade, (snapshot) => {
        if (!snapshot.empty) {
          setInternalGrade(snapshot.docs[0].data() as InternalGrade);
        } else {
          setInternalGrade(null);
        }
      }, (error) => {
        handleFirestoreError(error, OperationType.LIST, 'internalGrades');
      });

      return () => {
        unsubGrade();
      };
    }
  }, [selectedCourse, isTeacher, profile?.uid]);

  const handleBatchAttendance = async () => {
    if (selectedStudents.length === 0 || !startDate || !endDate || !selectedCourse) return;
    setIsSubmitting(true);
    
    try {
      const start = new Date(startDate + 'T12:00:00'); // noon local time avoids UTC midnight edge cases
      const end   = new Date(endDate   + 'T12:00:00');

      if (end < start) {
        alert('End date must be on or after the start date.');
        setIsSubmitting(false);
        return;
      }

      // Build list of date strings safely (copy date to avoid mutating loop variable)
      const datesToMark: string[] = [];
      const cursor = new Date(start);
      while (cursor <= end) {
        datesToMark.push(cursor.toISOString()); // noon-local → always same calendar day
        cursor.setDate(cursor.getDate() + 1);
      }

      // Use deterministic doc IDs: courseId_studentId_YYYY-MM-DD
      // This prevents duplicates if the teacher runs the same batch twice.
      // setDoc with {merge:true} is idempotent — safe to re-run.
      const promises: Promise<void>[] = [];
      for (const studentId of selectedStudents) {
        for (const isoDate of datesToMark) {
          const dateSlug = isoDate.split('T')[0]; // YYYY-MM-DD
          const recordId = `${selectedCourse}_${studentId}_${dateSlug}`;
          const recordRef = doc(db, 'attendance', recordId);
          promises.push(
            setDoc(recordRef, {
              id: recordId,
              studentId,
              courseId: selectedCourse,
              status: 'present',
              date: isoDate,
              source: 'event_batch',
              // sessionId is intentionally null — these records are matched
              // by the time-window fallback in generateClassReport
              sessionId: null,
            }, { merge: true }) // merge:true = idempotent re-runs
          );
        }
      }
      
      await Promise.all(promises);
      alert(`✓ Marked 'Present' for ${selectedStudents.length} student(s) across ${datesToMark.length} day(s).`);
      setSelectedStudents([]);
    } catch (error) {
      console.error('Error in batch attendance:', error);
      alert('Failed to batch mark attendance. Check network connection.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleStudent = (studentId: string) => {
    setSelectedStudents(prev => 
      prev.includes(studentId) 
        ? prev.filter(id => id !== studentId) 
        : [...prev, studentId]
    );
  };

  return (
    <div className="space-y-8">
      {/* Suspension Banner */}
      {isTeacher && profile?.suspended && (
        <div className="flex items-center gap-3 px-5 py-3 bg-orange-500 text-white rounded-2xl shadow-sm">
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
          <p className="text-sm font-bold">Account suspended by HOD — <span className="font-normal">View-only mode. Batch attendance is disabled.</span></p>
        </div>
      )}
      <header className="flex flex-col gap-4 md:flex-row md:items-center justify-between">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-neutral-900">
            {isTeacher ? "Batch Event Attendance" : "Mid-Semester Test Scores"}
          </h2>
          <p className="text-neutral-500 text-sm md:text-base">
            {isTeacher ? "Mass grant attendance to students skipping for institutional events." : "Official MST 1 and MST 2 grades assigned by your teachers."}
          </p>
        </div>
        <div className="flex items-center gap-2 w-full md:w-auto">
          <Select value={selectedCourse} onValueChange={setSelectedCourse}>
            <SelectTrigger className="w-full md:w-[200px] bg-white">
              <SelectValue placeholder="Select Classroom">
                {selectedCourse ? courses.find(c => c.id === selectedCourse)?.name ?? 'Select Classroom' : 'Select Classroom'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {courses.map(course => (
                <SelectItem key={course.id} value={course.id}>{course.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </header>

      {isTeacher ? (
        <Card className="border-none shadow-sm max-w-4xl mx-auto">
          <CardHeader className="bg-primary/5 rounded-t-xl border-b border-primary/10">
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-primary" />
              Event Attendance Wizard
            </CardTitle>
            <CardDescription>
              Select targeting dates and mark multiple students as Present instantly.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 md:p-6 grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
            
            <div className="space-y-4">
              <div className="flex justify-between items-center mb-1">
                  <label className="text-sm font-semibold flex items-center gap-2">
                    <Users className="w-4 h-4 text-neutral-600"/> Target Students ({selectedStudents.length})
                  </label>
                  <Button 
                      variant="ghost" 
                      size="sm" 
                      className="h-6 text-xs text-primary bg-primary/5"
                      onClick={() => {
                          if (selectedStudents.length === students.length && students.length > 0) setSelectedStudents([]);
                          else setSelectedStudents(students.map(s => s.uid));
                      }}
                  >
                      {selectedStudents.length === students.length && students.length > 0 ? "Deselect All" : "Select All"}
                  </Button>
              </div>
              <div className="h-[350px] overflow-y-auto border border-neutral-200 rounded-lg bg-neutral-50 p-2 space-y-1">
                {students.map(student => {
                  const isSelected = selectedStudents.includes(student.uid);
                  return (
                    <div 
                      key={student.uid} 
                      onClick={() => toggleStudent(student.uid)}
                      className={cn(
                        "flex items-center justify-between p-3 rounded-md cursor-pointer transition-colors border",
                        isSelected ? "bg-primary/10 border-primary/30" : "bg-white border-transparent hover:border-neutral-200 shadow-sm"
                      )}
                    >
                      <div>
                          <p className="font-semibold text-neutral-900 text-sm">{student.name}</p>
                          <p className="text-xs text-neutral-500 font-mono mt-0.5">Roll: {student.studentId || 'N/A'}</p>
                      </div>
                      <div className={cn("w-5 h-5 rounded border flex items-center justify-center", isSelected ? "bg-primary border-primary" : "border-neutral-300 bg-white")}>
                          {isSelected && <Check className="w-3 h-3 text-white" />}
                      </div>
                    </div>
                  );
                })}
                {students.length === 0 && (
                  <div className="h-full flex items-center justify-center text-sm text-neutral-400">
                    No students found in this course.
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-6">
              <div className="space-y-4 bg-neutral-50 p-4 rounded-xl border border-neutral-200">
                <h4 className="font-semibold text-sm text-neutral-700">Target Date Range</h4>
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs text-neutral-500 font-medium">Start Date</label>
                    <Input 
                      type="date" 
                      value={startDate} 
                      onChange={(e) => setStartDate(e.target.value)}
                      className="bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-neutral-500 font-medium">End Date (Inclusive)</label>
                    <Input 
                      type="date" 
                      value={endDate}
                      min={startDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-neutral-100">
                <Button 
                  className="w-full gap-2 py-6 text-base shadow-lg shadow-primary/20"
                  onClick={handleBatchAttendance}
                  disabled={selectedStudents.length === 0 || !startDate || !endDate || isSubmitting || !!profile?.suspended}
                >
                  {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
                  {profile?.suspended
                    ? 'Suspended — Cannot Submit'
                    : isSubmitting
                      ? 'Processing...'
                      : `Mark ${selectedStudents.length} Student(s) Present`
                  }
                </Button>
                <p className="text-xs text-center text-neutral-400 mt-3 px-4">
                  This action pushes permanent attendance documents immediately. Ensure date inputs restrict to event days only.
                </p>
              </div>
            </div>

          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6 max-w-4xl mx-auto">
          {(() => {
            const mst1 = internalGrade?.msg1 ?? 0;
            const mst2 = internalGrade?.msg2 ?? 0;
            const maxMST = config.maxMarksPerExam ?? 24;
            const combinedAvg = Math.round((mst1 + mst2) / 2);
            const pct1 = maxMST > 0 ? Math.round((mst1 / maxMST) * 100) : 0;
            const pct2 = maxMST > 0 ? Math.round((mst2 / maxMST) * 100) : 0;

            const mstCards = [
              {
                label: 'Term 1', title: 'MST 1 Score',
                score: mst1, pct: pct1,
                topBar: 'bg-blue-500',
                iconBg: 'bg-blue-50', iconBorder: 'border-blue-100',
                badge: 'bg-blue-100 text-blue-700',
                scoreColor: 'text-blue-600',
                bar: 'bg-blue-500',
                icon: <Trophy className="w-6 h-6 text-blue-500" />,
              },
              {
                label: 'Term 2', title: 'MST 2 Score',
                score: mst2, pct: pct2,
                topBar: 'bg-purple-500',
                iconBg: 'bg-purple-50', iconBorder: 'border-purple-100',
                badge: 'bg-purple-100 text-purple-700',
                scoreColor: 'text-purple-600',
                bar: 'bg-purple-500',
                icon: <Target className="w-6 h-6 text-purple-500" />,
              },
            ];

            return (
              <>
                {/* 2-card MST layout — matches reference */}
                <div className="grid grid-cols-2 gap-4">
                  {mstCards.map((card) => (
                    <Card
                      key={card.title}
                      className="border-none shadow-sm bg-white overflow-hidden"
                    >
                      <div className={`h-1.5 w-full ${card.topBar}`} />
                      <CardContent className="p-6 flex flex-col items-center gap-3 text-center">
                        {/* Icon first */}
                        <div className={`w-14 h-14 ${card.iconBg} rounded-2xl flex items-center justify-center border ${card.iconBorder}`}>
                          {card.icon}
                        </div>
                        {/* Term badge below icon */}
                        <Badge className={`${card.badge} border-none text-[10px] font-bold px-2.5 py-0.5 rounded-full`}>
                          {card.label}
                        </Badge>
                        {/* Title */}
                        <p className="text-sm font-bold text-neutral-800">{card.title}</p>
                        {/* Score box */}
                        <div className="w-full bg-neutral-50 rounded-xl py-3 px-4">
                          <h4 className={`text-3xl font-black ${card.scoreColor} tracking-tight`}>
                            {card.score}
                            <span className="text-sm text-neutral-400 font-medium ml-0.5">/{maxMST}</span>
                          </h4>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>

                {/* Combined MST Average — single row */}
                <div className="flex items-center justify-between px-4 py-3 bg-white rounded-2xl shadow-sm border border-neutral-100">
                  <div>
                    <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest font-mono">Combined MST Average</p>
                    <p className="text-[10px] text-neutral-400 mt-0.5">Average of MST 1 + MST 2</p>
                  </div>
                  <div className="flex items-baseline gap-0.5">
                    <span className="text-lg font-black text-neutral-800">{combinedAvg}</span>
                    <span className="text-xs text-neutral-400 font-medium"> /{maxMST}</span>
                  </div>
                </div>
              </>
            );
          })()}
          </div>
      )}
    </div>
  );
}


