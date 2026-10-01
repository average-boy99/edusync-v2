/**
 * paperGenerator.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * AI-powered question paper generation using Gemini AI.
 * Falls back to a smart template engine when Gemini quota is exhausted.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { db } from './firebase';
import { collection, query, where, getDocs, doc, updateDoc, getDoc } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { GeneratedQuestion, PaperSection, GeneratedPaper } from '../types';
export type { GeneratedQuestion, PaperSection, GeneratedPaper };
import { GoogleGenAI } from '@google/genai';

// Direct Gemini SDK helper — works in local dev and production
async function callGeminiDirect(contents: any, model = 'gemini-2.5-flash'): Promise<string> {
  let activeKey = import.meta.env.VITE_GEMINI_API_KEY as string || '';
  const candidateKeys: string[] = [];
  
  try {
    const auth = getAuth();
    if (auth.currentUser) {
      // 1. Check user's personal saved keys first (always works regardless of rules)
      const userSnap = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (userSnap.exists()) {
        const data = userSnap.data();
        if (Array.isArray(data.geminiApiKeys)) {
          candidateKeys.push(...data.geminiApiKeys);
        }
      }
    }
    
    // 2. Also check global master pool
    const snap = await getDocs(collection(db, 'masterApiKeys'));
    if (!snap.empty) {
      const keys = snap.docs.map(d => d.data().key).filter(k => typeof k === 'string' && k.length > 20);
      candidateKeys.push(...keys);
    }
  } catch (e) {
    console.warn("Could not fetch some API keys (likely rules not deployed):", e);
  }

  // Pick a random key from all available valid keys to distribute quota usage
  const validKeys = [...new Set(candidateKeys.filter(k => typeof k === 'string' && k.length > 20))];
  if (validKeys.length > 0) {
    activeKey = validKeys[Math.floor(Math.random() * validKeys.length)];
  }

  if (!activeKey) throw new Error('No Gemini API key available. Please add one in Settings or set VITE_GEMINI_API_KEY.');
  const ai = new GoogleGenAI({ apiKey: activeKey });
  const response = await ai.models.generateContent({ model, contents });
  return response.text ?? '';
}



// ─────────────────────────────────────────────────────────────────────────────
// Template question banks per subject keyword
// ─────────────────────────────────────────────────────────────────────────────
const QUESTION_BANKS: Record<string, { short: string[]; medium: string[]; long: string[] }> = {
  default: {
    short: [
      'Define the fundamental concepts of {subject}.',
      'List any four important characteristics of {subject}.',
      'What is the significance of {subject} in modern computing?',
      'Differentiate between primary and secondary components in {subject}.',
      'State any two limitations of classical {subject} approaches.',
    ],
    medium: [
      'Explain the architecture and working of {subject} with a neat diagram.',
      'Describe the role of {topic} in {subject} with suitable examples.',
      'Compare and contrast two major techniques used in {subject}.',
      'How does {topic} improve the performance of {subject} systems? Explain.',
      'Illustrate the working mechanism of {topic} in {subject} with an example.',
    ],
    long: [
      'Discuss the complete lifecycle of {subject} and explain each phase in detail.',
      'Explain {topic} algorithm with steps, complexity analysis, and an example.',
      'Write a detailed note on the applications and challenges of {subject} in real-world scenarios.',
      'Design and explain a {subject} system that incorporates {topic}. Include architecture, components, and workflow.',
    ],
  },
  'artificial intelligence': {
    short: [
      'Define Artificial Intelligence and state its goals.',
      'What is the Turing Test? Explain briefly.',
      'Differentiate between strong AI and weak AI.',
      'Define Heuristic function with an example.',
      'What is a Markov Decision Process?',
      'State Bellman equation in context of MDP.',
      'Define inference engine in an expert system.',
    ],
    medium: [
      'Explain A* search algorithm with an example. Discuss its completeness and optimality.',
      'Describe Markov Decision Process (MDP) with components: states, actions, rewards, transitions.',
      'Explain the working of a Bayesian Network with a real-world example.',
      'Describe reinforcement learning and the role of reward signals.',
      'Explain the min-max algorithm used in game playing AI.',
    ],
    long: [
      'Discuss various search strategies in AI — BFS, DFS, A*, and Hill Climbing — with their advantages and limitations.',
      'Explain Markov Decision Process in detail. Derive the Bellman equation and explain policy iteration and value iteration algorithms.',
      'Write a detailed note on machine learning types (supervised, unsupervised, reinforcement) with algorithms and applications.',
      'Explain knowledge representation in AI. Discuss semantic networks, frames, and production rules with examples.',
    ],
  },
  'engineering mathematics': {
    short: [
      'Define Laplace Transform and state its linearity property.',
      'State the Convolution theorem for Laplace Transforms.',
      'Find the Laplace Transform of f(t) = t²e^(3t).',
      'Define Fourier Series and state Dirichlet conditions.',
      'What is the difference between ordinary and partial differential equations?',
      'State Cauchy-Euler equation and its standard form.',
      'Define rank of a matrix and state its properties.',
      'What are eigenvalues? State the characteristic equation.',
      "Define Beta and Gamma functions and state their relationship.",
      'State the conditions for a function to be analytic (Cauchy-Riemann equations).',
      'Define Z-transform and its region of convergence.',
      'State the initial value theorem for Laplace transform.',
    ],
    medium: [
      'Find the inverse Laplace Transform of F(s) = (2s+3) / (s²+4s+13) using partial fractions.',
      'Solve the differential equation d²y/dx² + 4dy/dx + 4y = e^(-2x) using the method of undetermined coefficients.',
      'Find the Fourier Series expansion of f(x) = x² in the interval (-π, π). Hence deduce the value of π²/6.',
      'Find the eigenvalues and eigenvectors of the matrix A = [[4,1],[2,3]].',
      'Solve the system of equations using Cramer\'s rule: 2x + y - z = 8, -3x - y + 2z = -11, -2x + y + 2z = -3.',
      "Apply Laplace transform to solve: y'' + 3y' + 2y = e^t, y(0) = 1, y'(0) = 0.",
      'Find the Z-transform of x(n) = (1/2)^n u(n) and determine its ROC.',
      'Evaluate ∫₀^∞ x³ e^(-x) dx using Gamma function.',
    ],
    long: [
      'Explain Laplace Transform in detail. Derive the transforms of standard functions (e^at, sin at, cos at, t^n) and prove the shifting theorems. Apply to solve a second-order ODE.',
      'Find the Fourier series of f(x) = |x| in (-π, π). Use the result to prove that π²/8 = 1 + 1/3² + 1/5² + .... Also find the half-range sine and cosine series.',
      'State and prove Cayley-Hamilton theorem. Use it to find A⁻¹ and A⁴ for a given 3×3 matrix. Explain its applications in solving systems of linear equations.',
      'Explain the concept of analytic functions and Cauchy-Riemann equations. Prove that an analytic function with constant modulus is constant. Find the harmonic conjugate of u = x³ - 3xy².',
      'Solve the partial differential equation: ∂²u/∂x² = c² ∂²u/∂t² (wave equation) using the method of separation of variables with boundary conditions.',
    ],
  },
  'mathematics': {
    short: [
      'Define limit of a function and state its epsilon-delta definition.',
      'State Rolle\'s theorem and its geometric interpretation.',
      'Define convergence of an infinite series.',
      'What is the Maclaurin series? Give the expansion of e^x.',
      'Define a vector space and list its axioms.',
      'State the fundamental theorem of calculus.',
      'Define a group and give an example.',
    ],
    medium: [
      'State and prove Mean Value Theorem. Give its geometric interpretation and application.',
      'Test the convergence of the series Σ(1/n²) using integral test.',
      'Find the rank of a matrix by reducing it to row echelon form.',
      'Expand f(x) = sin x in a Taylor series about x = π/2 up to four terms.',
      'Evaluate ∫∫ x²y dA over the region bounded by y=x and y=x².',
    ],
    long: [
      'Explain sequences and series of real numbers. State and prove the comparison test, ratio test, and root test for convergence.',
      'Discuss linear transformations: definition, matrix representation, kernel, range, rank-nullity theorem, with examples.',
      'Explain double and triple integrals. Evaluate using change of order of integration and change of variables (polar, cylindrical, spherical coordinates).',
      'Discuss complex numbers: modulus, argument, De Moivre\'s theorem, roots of complex numbers, and applications in solving polynomial equations.',
    ],
  },
  'mathematics i': {
    short: [
      'Define limit of a function and state its epsilon-delta definition.',
      'State Rolle\'s theorem and its geometric interpretation.',
      'Define convergence of an infinite series.',
      'What is the Maclaurin series? Give the expansion of e^x.',
      'Define a vector space and list its axioms.',
      'State the fundamental theorem of calculus.',
      'Find the rank of the matrix A = [[1, 2], [3, 4]].',
      'What is an eigenvalue? Write characteristic equation.',
    ],
    medium: [
      'State and prove Mean Value Theorem. Give its geometric interpretation.',
      'Test the convergence of the series sum(1/n²) using integral test.',
      'Find the rank of a matrix by reducing it to row echelon form.',
      'Expand f(x) = sin x in a Taylor series about x = pi/2.',
      'Evaluate double integral x²y dA over y=x and y=x².',
    ],
    long: [
      'Explain sequences and series of real numbers. State and prove the comparison test, ratio test, and root test for convergence.',
      'Discuss linear transformations: definition, matrix representation, kernel, range, rank-nullity theorem, with examples.',
      'Explain double and triple integrals. Evaluate using change of order of integration and change of variables (polar, cylindrical, spherical coordinates).',
    ],
  },
  'mathematics ii': {
    short: [
      'What is the difference between ordinary and partial differential equations?',
      'Define linear ordinary differential equation of second order.',
      'State the linearity property of Laplace Transforms.',
      'Find the Laplace Transform of f(t) = e^(3t) + cos(2t).',
      'Define the Z-transform and state its region of convergence.',
      'What is Cauchy-Euler equation? Write standard form.',
    ],
    medium: [
      'Find the inverse Laplace Transform of F(s) = (2s+3) / (s²+4s+13).',
      'Solve the differential equation d²y/dx² + 4dy/dx + 4y = e^(-2x).',
      'Apply Laplace transform to solve: y\'\' + 3y\' + 2y = e^t, y(0) = 1, y\'(0) = 0.',
      'Find the Z-transform of x(n) = (1/2)^n u(n) and determine its ROC.',
    ],
    long: [
      'Explain Laplace Transform in detail. Derive the transforms of standard functions (e^at, sin at, cos at, t^n) and prove the shifting theorems. Apply to solve a second-order ODE.',
      'State and prove Cayley-Hamilton theorem. Use it to find A⁻¹ and A⁴ for a given 3×3 matrix. Explain its applications.',
      'Explain ordinary differential equations of higher order. Discuss the methods of undetermined coefficients and variation of parameters with examples.',
    ],
  },
  'mathematics iii': {
    short: [
      'Define Fourier Series and state Dirichlet conditions.',
      'State the Convolution theorem for Fourier/Laplace Transforms.',
      'Define Z-transform and state its initial value theorem.',
      "Define Beta and Gamma functions and state their relationship.",
      'State the conditions for a function to be analytic (Cauchy-Riemann equations).',
      'Define harmonic conjugate of a function.',
    ],
    medium: [
      'Find the Fourier Series expansion of f(x) = x² in the interval (-pi, pi).',
      'Evaluate integral from 0 to infinity of x³ e^(-x) dx using Gamma function.',
      'Explain the concept of analytic functions and Cauchy-Riemann equations.',
      'Find the harmonic conjugate of u = x³ - 3xy².',
      'Evaluate Z-transform of standard discrete signals.',
    ],
    long: [
      'Find the Fourier series of f(x) = |x| in (-pi, pi). Use the result to prove that pi²/8 = 1 + 1/3² + 1/5² + .... Also find the half-range sine and cosine series.',
      'Solve the partial differential equation: d²u/dx² = c² d²u/dt² (wave equation) using the method of separation of variables with boundary conditions.',
      'State and prove Cauchy\'s Integral Formula. Evaluate complex integrals using residue theorem.',
    ],
  },
  'physics': {
    short: [
      'State Newton\'s second law of motion.',
      'Define simple harmonic motion and give two examples.',
      'What is the photoelectric effect? State Einstein\'s explanation.',
      'Define wave-particle duality.',
      'State Coulomb\'s law of electrostatics.',
      'What is Brewster\'s angle?',
    ],
    medium: [
      'Derive an expression for the energy stored in a charged capacitor.',
      'Explain interference of light and derive conditions for constructive and destructive interference.',
      'Describe the Bohr model of the hydrogen atom and derive the expression for energy levels.',
      'Explain the concept of polarization of light. Describe different methods of producing polarized light.',
      'Derive the expression for moment of inertia of a uniform disc about an axis through its center.',
    ],
    long: [
      'Explain Maxwell\'s equations in integral and differential form. Discuss their physical significance and derive the electromagnetic wave equation.',
      'Describe the special theory of relativity: postulates, Lorentz transformation, time dilation, length contraction, and mass-energy equivalence.',
      'Explain quantum mechanics: wave function, Schrödinger equation (time-dependent and independent), operators, and the uncertainty principle.',
      'Discuss lasers: principle of stimulated emission, Einstein coefficients, population inversion, types of lasers, and applications.',
    ],
  },
  'electronics': {
    short: [
      'Define a p-n junction and explain its formation.',
      'What is the difference between BJT and FET?',
      'Define bandwidth of an amplifier.',
      'State Kirchhoff\'s current law and voltage law.',
      'What is the purpose of a Zener diode?',
    ],
    medium: [
      'Explain the working of a common-emitter BJT amplifier with its frequency response.',
      'Describe the characteristics of an ideal operational amplifier and design an inverting amplifier.',
      'Explain the working of a MOSFET. Compare enhancement and depletion type MOSFETs.',
      'Describe RC coupled amplifier: circuit, working, and frequency response curve.',
      'Explain the 555 timer IC in astable and monostable modes with timing calculations.',
    ],
    long: [
      'Explain feedback in amplifiers. Derive expressions for gain, input impedance, output impedance, and bandwidth with negative feedback. Discuss types of feedback topologies.',
      'Explain oscillators: Barkhausen criterion, RC phase shift oscillator, Colpitts oscillator, and Hartley oscillator with design equations.',
      'Discuss digital logic families (TTL, CMOS, ECL): characteristics, noise margin, fan-out, propagation delay, and power dissipation.',
      'Explain analog-to-digital and digital-to-analog converters: types, working principles, resolution, and accuracy.',
    ],
  },
  'data structures': {
    short: [
      'Define time complexity and space complexity.',
      'What is a balanced binary tree?',
      'Differentiate between stack and queue.',
      'What is hashing? State its importance.',
      'Define graph traversal.',
    ],
    medium: [
      'Explain AVL tree and its rotation operations with examples.',
      'Describe Dijkstra\'s shortest path algorithm with a suitable example.',
      'Explain merge sort with algorithm and time complexity analysis.',
      'Describe binary search tree operations: insert, delete, and search.',
      'Explain hashing techniques and collision resolution strategies.',
    ],
    long: [
      'Explain B-Tree and B+ Tree with insertion and deletion operations.',
      'Discuss graph representation methods and traversal algorithms (BFS and DFS) with examples.',
      'Write a detailed note on sorting algorithms: Quick Sort, Merge Sort, and Heap Sort with complexity analysis.',
      'Explain dynamic programming approach with examples of matrix chain multiplication and longest common subsequence.',
    ],
  },
  'operating system': {
    short: [
      'Define process and thread.',
      'What is deadlock? State its conditions.',
      'Differentiate between paging and segmentation.',
      'Define critical section problem.',
      'What is virtual memory?',
    ],
    medium: [
      'Explain CPU scheduling algorithms: FCFS, SJF, and Round Robin with examples.',
      'Describe the Banker\'s Algorithm for deadlock avoidance.',
      'Explain page replacement algorithms: FIFO, LRU, and Optimal.',
      'Describe semaphore and its use in process synchronization.',
      'Explain file system structure and directory organization.',
    ],
    long: [
      'Discuss deadlock — its causes, prevention, avoidance, and detection — with examples.',
      'Explain memory management techniques: paging, segmentation, and virtual memory in detail.',
      'Discuss process synchronization problems (producer-consumer, readers-writers, dining philosophers) with solutions.',
      'Explain file systems: allocation methods, directory structures, and disk scheduling algorithms.',
    ],
  },
  'computer networks': {
    short: [
      'Define OSI model and list its layers.',
      'What is the difference between TCP and UDP?',
      'Define IP address and subnet mask.',
      'What is DNS? Explain its role.',
      'Define routing and state its types.',
    ],
    medium: [
      'Explain the TCP/IP model and compare it with the OSI model.',
      'Describe the working of CSMA/CD protocol with an example.',
      'Explain IP addressing and subnetting with an example.',
      'Describe distance vector routing algorithm with an example.',
      'Explain HTTP and HTTPS protocols with their differences.',
    ],
    long: [
      'Explain the OSI reference model in detail — layers, protocols, and functions at each layer.',
      'Discuss TCP — its connection establishment (3-way handshake), flow control, and congestion control mechanisms.',
      'Explain routing algorithms: Distance Vector, Link State, and their comparison.',
      'Describe network security threats and countermeasures including firewalls, encryption, and VPN.',
    ],
  },
};

/**
 * Returns the best matching question bank for a given subject.
 */
function getQuestionBank(subject: string) {
  const key = subject.toLowerCase();
  const normalized = key.replace(/[^a-z0-9]/g, '');

  // Custom mapping for M1, M2, M3
  if (
    normalized.includes('math1') || 
    normalized.includes('m1') || 
    normalized.includes('mathi') || 
    normalized.includes('mathematics1') || 
    normalized.includes('mathematicsi') ||
    normalized.includes('mathsmatics1') || 
    normalized.includes('mathsmaticsi') ||
    normalized.includes('maths1') ||
    normalized.includes('mathsi')
  ) {
    return QUESTION_BANKS['mathematics i'] || QUESTION_BANKS['mathematics'];
  }
  if (
    normalized.includes('math2') || 
    normalized.includes('m2') || 
    normalized.includes('mathii') || 
    normalized.includes('mathematics2') || 
    normalized.includes('mathematicsii') ||
    normalized.includes('mathsmatics2') || 
    normalized.includes('mathsmaticsii') ||
    normalized.includes('maths2') ||
    normalized.includes('mathsii')
  ) {
    return QUESTION_BANKS['mathematics ii'] || QUESTION_BANKS['engineering mathematics'];
  }
  if (
    normalized.includes('math3') || 
    normalized.includes('m3') || 
    normalized.includes('mathiii') || 
    normalized.includes('mathematics3') || 
    normalized.includes('mathematicsiii') ||
    normalized.includes('mathsmatics3') || 
    normalized.includes('mathsmaticsiii') ||
    normalized.includes('maths3') ||
    normalized.includes('mathsiii')
  ) {
    return QUESTION_BANKS['mathematics iii'] || QUESTION_BANKS['engineering mathematics'];
  }
  
  for (const bankKey of Object.keys(QUESTION_BANKS)) {
    if (bankKey !== 'default' && key.includes(bankKey)) {
      return QUESTION_BANKS[bankKey];
    }
  }
  return QUESTION_BANKS['default'];
}

/**
 * Fills placeholders in a question template string.
 */
function fillTemplate(template: string, subject: string, topic: string): string {
  return template
    .replace(/\{subject\}/gi, subject)
    .replace(/\{topic\}/gi, topic || subject);
}

/**
 * Builds a question paper from templates when Gemini is unavailable.
 */
function generateTemplatePaper(
  subject: string,
  semester: string,
  type: 'MST' | 'Final',
  topics: string,
): GeneratedPaper {
  const isMST = type === 'MST';
  const marks = isMST ? 24 : 60;
  const time = isMST ? '1.5 Hours' : '3 Hours';
  const bank = getQuestionBank(subject);
  const topicLabel = topics || subject;

  const shuffle = <T>(arr: T[]) => [...arr].sort(() => Math.random() - 0.5);

  if (isMST) {
    // MST: 24 marks
    // Sec A: 4 x 2 = 8 (compulsory)
    // Sec B: 3 (do 2) x 4 = 8
    // Sec C: 2 (do 1) x 8 = 8
    const shortQs = shuffle(bank.short).slice(0, 4).map((t, i) => ({
      id: `A${i + 1}`,
      text: fillTemplate(t, subject, topicLabel),
      marks: 2,
    }));
    const medQs = shuffle(bank.medium).slice(0, 3).map((t, i) => ({
      id: `B${i + 1}`,
      text: fillTemplate(t, subject, topicLabel),
      marks: 4,
    }));
    const longQs = shuffle(bank.long).slice(0, 2).map((t, i) => ({
      id: `C${i + 1}`,
      text: fillTemplate(t, subject, topicLabel),
      marks: 8,
    }));

    return {
      subjectName: subject,
      semester,
      type,
      totalMarks: marks,
      timeAllowed: time,
      topicsCovered: topics ? topics.split(',').map(t => t.trim()) : [subject],
      generatedBy: 'Template',
      sections: [
        { title: 'Section A', description: 'Attempt all questions. (4 x 2 = 8 marks)', questions: shortQs },
        { title: 'Section B', description: 'Attempt any two questions. (2 x 4 = 8 marks)', questions: medQs },
        { title: 'Section C', description: 'Attempt any one question. (1 x 8 = 8 marks)', questions: longQs },
      ],
    };
  } else {
    // Final: 60 marks
    // Sec A: 10 x 2 = 20 (compulsory)
    // Sec B: 5 (do 4) x 5 = 20
    // Sec C: 3 (do 2) x 10 = 20
    const shortQs = shuffle(bank.short).slice(0, 5).flatMap((t, i) => [
      { id: `A${i * 2 + 1}`, text: fillTemplate(t, subject, topicLabel), marks: 2 },
      { id: `A${i * 2 + 2}`, text: fillTemplate(bank.short[(i + 3) % bank.short.length] || t, subject, topicLabel), marks: 2 },
    ]).slice(0, 10);
    
    const medQs = shuffle(bank.medium).slice(0, 5).map((t, i) => ({
      id: `B${i + 1}`,
      text: fillTemplate(t, subject, topicLabel),
      marks: 5,
    }));
    const longQs = shuffle(bank.long).slice(0, 3).map((t, i) => ({
      id: `C${i + 1}`,
      text: fillTemplate(t, subject, topicLabel),
      marks: 10,
    }));

    return {
      subjectName: subject,
      semester,
      type,
      totalMarks: marks,
      timeAllowed: time,
      topicsCovered: topics ? topics.split(',').map(t => t.trim()) : [subject],
      generatedBy: 'Template',
      sections: [
        { title: 'Section A', description: 'Attempt all questions. (10 x 2 = 20 marks)', questions: shortQs },
        { title: 'Section B', description: 'Attempt any four questions. (4 x 5 = 20 marks)', questions: medQs },
        { title: 'Section C', description: 'Attempt any two questions. (2 x 10 = 20 marks)', questions: longQs },
      ],
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main export — tries Gemini first, falls back to template
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetches text from recently uploaded papers for the same subject to provide 
 * context for the AI to learn from and avoid duplication.
 */
async function fetchReferencePapers(subject: string): Promise<string[]> {
  try {
    const q = query(
      collection(db, 'questionPapers'),
      where('subjectName', '==', subject)
    );
    const snap = await getDocs(q);
    
    // Sort in-memory by createdAt descending to avoid requiring a composite Firestore index
    const sortedDocs = [...snap.docs].sort((a, b) => {
      const timeA = a.data().createdAt?.seconds || 0;
      const timeB = b.data().createdAt?.seconds || 0;
      return timeB - timeA;
    });

    return sortedDocs
      .slice(0, 3)
      .map(doc => doc.data().textFingerprint as string)
      .filter(text => !!text && text.length > 50);
  } catch (err) {
    console.warn('[PaperGenerator] Failed to fetch reference papers:', err);
    return [];
  }
}

/**
 * Returns explicit IKGPTU syllabus topic hints for a given subject + semester.
 * This prevents Gemini from mixing up topics across semesters or guessing wrong.
 */
function getSyllabusHint(subject: string, semester?: string): string {
  const norm = subject.toLowerCase().replace(/[^a-z0-9]/g, '');
  const sem = semester ? semester.replace(/[^0-9]/g, '') : '';

  // ─── MATHEMATICS ───────────────────────────────────────────────────────────

  // Engineering / Applied Mathematics I  (Sem 1 — Calculus, Series, Linear Algebra basics)
  if (
    norm.includes('engineeringmathematicsi') ||
    norm.includes('appliedmathematicsi') ||
    (norm.includes('mathematics') && (norm.endsWith('i') || norm.endsWith('1')) && !norm.includes('ii') && !norm.includes('iii')) ||
    norm.includes('math1') || norm.includes('maths1') || norm === 'm1'
  ) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Engineering Mathematics I / M1 — Semester 1):
UNIT 1 — Differential Calculus: successive differentiation, Leibniz theorem, limits, continuity, Rolle's theorem, Mean Value theorems, Taylor/Maclaurin series, L'Hopital's rule, curve tracing
UNIT 2 — Integral Calculus: definite/indefinite integrals, integration techniques (by parts, partial fractions), reduction formulas, beta/gamma functions, applications of integration (area, volume)
UNIT 3 — Sequences & Series: convergence tests (comparison, ratio, root, Raabe's), power series, uniform convergence
UNIT 4 — Matrices: rank, echelon form, system of linear equations (Gauss elimination), eigenvalues/eigenvectors (2x2, 3x3), Cayley-Hamilton theorem (introduction)
UNIT 5 — Partial Differentiation: partial derivatives, Euler's theorem, total differential, maxima/minima of two variables, Lagrange multipliers

⚠️ DO NOT include: Laplace transforms, Z-transforms, ODEs/PDEs, complex analysis, Fourier transforms/series — those are M2/M3.
📝 DIFFICULTY: Keep questions at INTRODUCTORY level. Use simple 2x2 or 3x3 matrices, basic integrals, straightforward differentiation.`;
  }

  // Engineering / Applied Mathematics II  (Sem 2 — ODEs, Laplace, Advanced Matrices)
  if (
    norm.includes('engineeringmathematicsii') ||
    norm.includes('appliedmathematicsii') ||
    (norm.includes('mathematics') && (norm.endsWith('ii') || norm.endsWith('2')) && !norm.includes('iii')) ||
    norm.includes('math2') || norm.includes('maths2') || norm === 'm2'
  ) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Engineering Mathematics II / M2 — Semester 2):
UNIT 1 — Ordinary Differential Equations (1st order): exact, linear, Bernoulli, homogeneous, applications (growth/decay, Newton's cooling)
UNIT 2 — Higher Order Linear ODEs: complementary function, particular integral (operator method, undetermined coefficients, variation of parameters)
UNIT 3 — Cauchy-Euler Equations, Legendre equations, simultaneous ODEs
UNIT 4 — Laplace Transforms: definition, transforms of standard functions (e^at, sin, cos, t^n), inverse Laplace, shifting theorems, convolution, solving ODEs with Laplace
UNIT 5 — Matrices (Advanced): diagonalization, matrix exponential, quadratic forms, orthogonal matrices, singular value

⚠️ DO NOT include: Fourier series/transforms, Z-transforms, complex analysis, PDEs, basic calculus — those are M1/M3.
📝 DIFFICULTY: Moderate level. Use clear ODE problems, standard Laplace pairs, 3x3 matrices.`;
  }

  // Engineering / Applied Mathematics III  (Sem 3 — Fourier, Complex, PDE, Z-transform)
  if (
    norm.includes('engineeringmathematicsiii') ||
    norm.includes('appliedmathematicsiii') ||
    (norm.includes('mathematics') && (norm.endsWith('iii') || norm.endsWith('3'))) ||
    norm.includes('math3') || norm.includes('maths3') || norm === 'm3'
  ) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Engineering Mathematics III / M3 — Semester 3):
UNIT 1 — Fourier Series: expansion (full range, half range), Parseval's theorem, harmonic analysis, practical harmonic analysis
UNIT 2 — Fourier Transforms: definition, inverse, sine/cosine transforms, convolution theorem, applications
UNIT 3 — Partial Differential Equations: formation, Lagrange method, Charpit method, classification, separation of variables, wave/heat/Laplace equation
UNIT 4 — Complex Analysis: analytic functions, Cauchy-Riemann equations, harmonic functions, Milne-Thomson, conformal mapping, bilinear transformation
UNIT 5 — Complex Integration & Z-Transforms: contour integration, Cauchy integral formula, residue theorem, Laurent series, Z-transform, inverse Z-transform, difference equations

⚠️ DO NOT include: basic calculus, ODEs, Laplace transforms, basic matrices — those are M1/M2.
📝 DIFFICULTY: Standard B.Tech level. Use clean functions for Fourier, standard PDE boundary conditions.`;
  }

  // ─── PHYSICS ───────────────────────────────────────────────────────────────

  if (norm.includes('physics') || norm.includes('appliedphysics') || norm.includes('engineeringphysics')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Engineering Physics — Semester 1):
UNIT 1 — Optics: interference (Newton's rings, thin films), diffraction (single slit, grating), polarization (Malus law, Brewster angle)
UNIT 2 — Quantum Mechanics: de Broglie hypothesis, Heisenberg uncertainty, Schrödinger equation (particle in a box), wave function, probability
UNIT 3 — Laser & Fiber Optics: spontaneous/stimulated emission, He-Ne laser, Ruby laser, optical fiber (numerical aperture, modes, losses)
UNIT 4 — Solid State Physics: crystal structures (BCC, FCC, HCP), Miller indices, Bragg's law, X-ray diffraction
UNIT 5 — Electromagnetic Theory: Maxwell's equations (basics), electromagnetic waves, Poynting vector

📝 DIFFICULTY: Keep questions CALCULATION-BASED. Provide specific wavelengths, slit widths, crystal parameters.`;
  }

  // ─── CHEMISTRY ─────────────────────────────────────────────────────────────

  if (norm.includes('chemistry') || norm.includes('appliedchemistry') || norm.includes('engineeringchemistry')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Engineering Chemistry — Semester 1):
UNIT 1 — Water Technology: hardness (temporary/permanent), estimation (EDTA, soap), boiler problems, water softening (ion exchange, reverse osmosis)
UNIT 2 — Corrosion: types, mechanisms (dry/wet), factors affecting, prevention methods (cathodic protection, coatings)
UNIT 3 — Polymers: classification, polymerization mechanisms, plastics (thermoplastic vs thermosetting), rubber (vulcanization)
UNIT 4 — Fuels: classification, calorific value (Dulong's formula), proximate/ultimate analysis, petroleum refining
UNIT 5 — Spectroscopy & Electrochemistry: UV-Vis basics, IR spectroscopy, electrochemical cells, Nernst equation

📝 DIFFICULTY: Numerical problems with specific data (hardness values, calorific calculations, Nernst equation).`;
  }

  // ─── PROGRAMMING (C/C++) ───────────────────────────────────────────────────

  if (norm.includes('cprogramming') || norm.includes('programmingc') || norm.includes('programminginc') ||
      norm.includes('fundamentalsofcomputer') || norm.includes('computerprogramming') ||
      (norm.includes('programming') && (sem === '1' || sem === '2'))) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (C Programming — Semester 1/2):
UNIT 1 — Basics: data types, variables, operators, expressions, I/O functions, type casting
UNIT 2 — Control Structures: if-else, switch, loops (for, while, do-while), break/continue, nested loops
UNIT 3 — Functions: declaration, definition, call by value/reference, recursion, storage classes
UNIT 4 — Arrays & Strings: 1D/2D arrays, string functions (strlen, strcmp, strcpy, strcat), array of strings
UNIT 5 — Pointers & Structures: pointer arithmetic, pointer to array/function, dynamic memory (malloc, calloc, free), structures, unions, file handling

📝 DIFFICULTY: Write-the-output questions, small code writing (15-20 lines max), tracing loops.`;
  }

  // ─── DATA STRUCTURES ──────────────────────────────────────────────────────

  if (norm.includes('datastructure') || norm.includes('ds') || norm.includes('datastructures')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Data Structures — Semester 3):
UNIT 1 — Arrays & Linked Lists: operations, circular/doubly linked lists, polynomial representation
UNIT 2 — Stacks & Queues: array/linked implementation, infix-to-postfix, postfix evaluation, circular queue, deque, priority queue
UNIT 3 — Trees: binary trees, BST (insertion, deletion, traversal), AVL trees (rotations), heap, Huffman coding
UNIT 4 — Graphs: BFS, DFS, adjacency matrix/list, shortest path (Dijkstra), MST (Prim, Kruskal), topological sort
UNIT 5 — Sorting & Searching: bubble, selection, insertion, merge sort, quick sort, radix sort, binary search, hashing (open/closed addressing)

📝 DIFFICULTY: Trace-through questions (show step-by-step execution), draw tree/graph after operations, write pseudocode.`;
  }

  // ─── DBMS ──────────────────────────────────────────────────────────────────

  if (norm.includes('dbms') || norm.includes('databasemanagement') || norm.includes('database')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Database Management Systems — Semester 4/5):
UNIT 1 — Relational Model: ER diagrams, relational algebra, relational calculus, functional dependencies, keys
UNIT 2 — SQL: DDL, DML, aggregate functions, joins (inner/outer/self), subqueries, views, triggers
UNIT 3 — Normalization: 1NF, 2NF, 3NF, BCNF, decomposition, lossless join, dependency preservation
UNIT 4 — Transaction Management: ACID properties, serializability, concurrency control (2PL, timestamp), deadlock
UNIT 5 — File Organization & Indexing: B-tree, B+ tree, hashing, ISAM, query optimization basics

📝 DIFFICULTY: Write SQL queries, normalize given tables, draw ER diagrams, check serializability of schedules.`;
  }

  // ─── OPERATING SYSTEMS ─────────────────────────────────────────────────────

  if (norm.includes('operatingsystem') || norm.includes('os')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Operating Systems — Semester 4/5):
UNIT 1 — Process Management: process states, PCB, scheduling algorithms (FCFS, SJF, Priority, Round Robin), Gantt charts
UNIT 2 — Process Synchronization: critical section, Peterson's solution, semaphores, monitors, classical problems (producer-consumer, reader-writer, dining philosophers)
UNIT 3 — Deadlock: conditions, RAG, Banker's algorithm, detection, recovery
UNIT 4 — Memory Management: paging, segmentation, page replacement (FIFO, LRU, Optimal), virtual memory, thrashing
UNIT 5 — File Systems & Disk Scheduling: file allocation (contiguous, linked, indexed), disk scheduling (FCFS, SSTF, SCAN, C-SCAN)

📝 DIFFICULTY: Numerical problems — calculate waiting time, turnaround time, page faults, Banker's algorithm with specific data.`;
  }

  // ─── COMPUTER ORGANIZATION & ARCHITECTURE ──────────────────────────────────

  if (norm.includes('computerorganization') || norm.includes('coa') || norm.includes('computerarchitecture') ||
      norm.includes('digitalelectronics') || norm.includes('digitallogic')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Computer Organization & Architecture — Semester 3/4):
UNIT 1 — Number Systems & Boolean Algebra: binary/octal/hex conversions, 1's/2's complement, K-maps (up to 4 variables), logic gates, Boolean simplification
UNIT 2 — Combinational Circuits: adders, subtractors, multiplexers, decoders, encoders, comparators
UNIT 3 — Sequential Circuits: flip-flops (SR, JK, D, T), registers, counters (synchronous/asynchronous), state diagrams
UNIT 4 — CPU Organization: instruction cycle, addressing modes, ALU design, hardwired vs microprogrammed control
UNIT 5 — Memory & I/O: cache mapping (direct, associative, set-associative), virtual memory, DMA, interrupts, bus architecture

📝 DIFFICULTY: Solve K-maps, design circuits, trace instruction execution, calculate cache hit/miss.`;
  }

  // ─── COMPUTER NETWORKS ─────────────────────────────────────────────────────

  if (norm.includes('computernetwork') || norm.includes('cn') || norm.includes('datacomm') || norm.includes('networking')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Computer Networks — Semester 5/6):
UNIT 1 — Physical & Data Link Layer: OSI model, TCP/IP model, framing, error detection (CRC, checksum, Hamming code), flow control (sliding window)
UNIT 2 — Medium Access: ALOHA, CSMA/CD, CSMA/CA, Ethernet (802.3), Token Ring, FDDI
UNIT 3 — Network Layer: IP addressing (classful/CIDR/subnetting), routing algorithms (distance vector, link state, Dijkstra), OSPF, BGP, NAT
UNIT 4 — Transport Layer: TCP vs UDP, 3-way handshake, congestion control (slow start, AIMD), flow control
UNIT 5 — Application Layer: DNS, HTTP, FTP, SMTP, DHCP, network security basics (firewalls, encryption)

📝 DIFFICULTY: Subnetting calculations, CRC division, Hamming code, sliding window scenarios with specific frame sizes.`;
  }

  // ─── SOFTWARE ENGINEERING ──────────────────────────────────────────────────

  if (norm.includes('softwareengineering') || norm.includes('se') || norm.includes('softdev')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Software Engineering — Semester 5/6):
UNIT 1 — Software Process Models: waterfall, spiral, agile, V-model, incremental, RAD, prototyping
UNIT 2 — Requirements Engineering: SRS document, functional/non-functional requirements, use case diagrams
UNIT 3 — Design: modularity, coupling, cohesion, DFD (level 0/1/2), UML diagrams (class, sequence, activity, state)
UNIT 4 — Testing: unit/integration/system/acceptance, black-box (boundary value, equivalence partitioning), white-box (statement/branch/path coverage), cyclomatic complexity
UNIT 5 — Project Management: COCOMO model, function point analysis, risk management, SCM, quality metrics

📝 DIFFICULTY: Draw DFDs, calculate cyclomatic complexity, compute COCOMO estimates, design use case diagrams.`;
  }

  // ─── OBJECT ORIENTED PROGRAMMING (Java/C++) ────────────────────────────────

  if (norm.includes('oop') || norm.includes('objectorientedprogramming') || norm.includes('java') || norm.includes('oops') ||
      (norm.includes('cplusplus') || norm.includes('c++'))) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Object Oriented Programming — Semester 3/4):
UNIT 1 — OOP Concepts: classes, objects, encapsulation, abstraction, constructors/destructors, this pointer/reference
UNIT 2 — Inheritance: single, multilevel, hierarchical, multiple (C++), hybrid, method overriding, super/base keyword
UNIT 3 — Polymorphism: compile-time (function/operator overloading), runtime (virtual functions, abstract classes, interfaces)
UNIT 4 — Templates/Generics & Exception Handling: function/class templates, try-catch-finally, custom exceptions
UNIT 5 — File Handling & STL/Collections: file I/O streams, serialization, vectors, maps, sets, iterators

📝 DIFFICULTY: Write class definitions, trace inheritance hierarchies, predict output of polymorphism code.`;
  }

  // ─── DESIGN & ANALYSIS OF ALGORITHMS ───────────────────────────────────────

  if (norm.includes('algorithm') || norm.includes('daa') || norm.includes('designandanalysis')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Design & Analysis of Algorithms — Semester 4/5):
UNIT 1 — Analysis: asymptotic notations (Big O, Omega, Theta), recurrence relations (Master theorem, substitution), amortized analysis
UNIT 2 — Divide & Conquer: merge sort, quick sort, Strassen's matrix multiplication, closest pair
UNIT 3 — Greedy: activity selection, fractional knapsack, Huffman coding, job sequencing, minimum spanning tree
UNIT 4 — Dynamic Programming: 0/1 knapsack, LCS, matrix chain multiplication, Floyd-Warshall, Bellman-Ford, coin change
UNIT 5 — Backtracking & Branch-and-Bound: N-Queens, graph coloring, Hamiltonian cycle, TSP, NP-completeness basics

📝 DIFFICULTY: Solve with specific inputs (show tables for DP, trace greedy choices, apply Master theorem).`;
  }

  // ─── COMPILER DESIGN ───────────────────────────────────────────────────────

  if (norm.includes('compiler') || norm.includes('compilerdesign') || norm.includes('cd')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Compiler Design — Semester 6/7):
UNIT 1 — Lexical Analysis: regular expressions, finite automata (DFA/NFA), NFA to DFA conversion, LEX tool
UNIT 2 — Syntax Analysis: CFG, top-down parsing (recursive descent, LL(1)), bottom-up parsing (LR(0), SLR, CLR, LALR), YACC
UNIT 3 — Syntax-Directed Translation: SDT schemes, S-attributed/L-attributed grammars, intermediate code (three-address code, quadruples, triples)
UNIT 4 — Code Optimization: local/global optimization, loop optimization, DAG representation, peephole optimization
UNIT 5 — Code Generation: register allocation, instruction selection, runtime environments (stack/heap)

📝 DIFFICULTY: Construct parse tables, convert NFA→DFA, generate three-address code, optimize given code.`;
  }

  // ─── WEB TECHNOLOGIES ──────────────────────────────────────────────────────

  if (norm.includes('webtech') || norm.includes('webtechnology') || norm.includes('webdevelopment') || norm.includes('webprogramming')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Web Technologies — Semester 5/6):
UNIT 1 — HTML & CSS: HTML5 elements, forms, tables, CSS selectors, box model, flexbox, responsive design
UNIT 2 — JavaScript: variables, functions, DOM manipulation, events, ES6 (arrow functions, promises, async/await)
UNIT 3 — Server-side: PHP/Node.js basics, form handling, sessions, cookies, file upload
UNIT 4 — Database connectivity: MySQL with PHP/Node, CRUD operations, prepared statements
UNIT 5 — Frameworks & XML: AJAX, JSON, REST APIs, XML/XSLT/DTD basics, MVC architecture

📝 DIFFICULTY: Write HTML/CSS/JS code snippets, explain output, design forms, write SQL queries.`;
  }

  // ─── ARTIFICIAL INTELLIGENCE / MACHINE LEARNING ────────────────────────────

  if (norm.includes('artificialintelligence') || norm.includes('ai') || norm.includes('machinelearning') || norm.includes('ml')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (AI / Machine Learning — Semester 6/7/8):
UNIT 1 — Search: BFS, DFS, iterative deepening, A* algorithm, heuristic functions, hill climbing
UNIT 2 — Knowledge Representation: propositional logic, predicate logic, resolution, unification, forward/backward chaining
UNIT 3 — Machine Learning Basics: supervised vs unsupervised, linear regression, logistic regression, decision trees, KNN
UNIT 4 — Neural Networks: perceptron, backpropagation, activation functions, CNNs basics, overfitting/underfitting
UNIT 5 — Advanced Topics: Bayesian networks, SVM, clustering (K-means, hierarchical), ensemble methods (bagging, boosting), evaluation metrics

📝 DIFFICULTY: Trace A* with given heuristics, calculate regression coefficients, draw decision trees with given data.`;
  }

  // ─── THEORY OF COMPUTATION ─────────────────────────────────────────────────

  if (norm.includes('theoryofcomputation') || norm.includes('toc') || norm.includes('automata') || norm.includes('formallan')) {
    return `STRICT SYLLABUS FOR THIS SUBJECT (Theory of Computation — Semester 5/6):
UNIT 1 — Finite Automata: DFA, NFA, ε-NFA, equivalence, minimization, regular expressions
UNIT 2 — Regular Languages: pumping lemma, closure properties, Myhill-Nerode theorem
UNIT 3 — Context-Free Languages: CFG, parse trees, ambiguity, CNF, GNF, pushdown automata (PDA)
UNIT 4 — Turing Machines: definition, variants (multi-tape, non-deterministic), Church-Turing thesis, recursive/recursively enumerable languages
UNIT 5 — Undecidability & Complexity: halting problem, Rice's theorem, P vs NP, NP-complete, NP-hard, reductions

📝 DIFFICULTY: Design DFA/NFA for given languages, convert RE to FA, prove pumping lemma, design TMs.`;
  }

  return ''; // No special hint for other subjects — prompt will rely on reference papers or general knowledge
}

export async function generateAIPaper(
  subject: string,
  semester: string,
  type: string,
  topics: string = '',
  _apiKey?: string,
  configOverride?: { instituteName?: string; maxMarksPerExam?: number; maxFinalMarks?: number; examName?: string },
): Promise<GeneratedPaper> {
  const instituteName = configOverride?.instituteName ?? 'IKGPTU';
  const mstMarks      = configOverride?.maxMarksPerExam ?? 24;
  const finalMarks    = configOverride?.maxFinalMarks   ?? 60;
  // Step 1: Fetch reference content from existing papers (AI Learning Feature)
  const referenceTexts = await fetchReferencePapers(subject);
  const hasReferences = referenceTexts.length > 0;

  // Normalize type: MST1, MST2, MST all → isMST = true
  const typeNorm = type.toUpperCase();
  const isMST = typeNorm === 'MST' || typeNorm === 'MST1' || typeNorm === 'MST2' || typeNorm.startsWith('MST');
  const marks = isMST ? mstMarks : finalMarks;
  const time  = isMST ? '1.5 Hours' : '3 Hours';

  const formatRequirement = isMST 
    ? (marks === 24
        ? `- Section A: 4 Short answer questions (2 marks each, ALL compulsory) → 4 × 2 = 8 marks
- Section B: 3 Medium answer questions (4 marks each, attempt ANY 2 out of 3) → 2 × 4 = 8 marks
- Section C: 2 Long answer questions (8 marks each, attempt ANY 1 out of 2) → 1 × 8 = 8 marks
- TOTAL ATTEMPTED = 8 + 8 + 8 = 24 marks
- NOTE: Generate exactly 4 + 3 + 2 = 9 questions total. The student attempts 4 + 2 + 1 = 7 questions.`
        : `- Section A: Short answer questions (all compulsory)
- Section B: Medium answer questions (choice-based — one question is optional)
- Section C: Long descriptive answer questions (choice-based — one question is optional)
- Total paper marks across all attempted questions MUST sum to exactly ${marks} marks.`)
    : (marks === 60
        ? `- Section A: 10 Short answer questions (2 marks each, all compulsory) → 10 × 2 = 20 marks
- Section B: 5 Medium answer questions (5 marks each, attempt any 4) → 4 × 5 = 20 marks
- Section C: 3 Long answer questions (10 marks each, attempt any 2) → 2 × 10 = 20 marks
- TOTAL ATTEMPTED = 20 + 20 + 20 = 60 marks`
        : `- Section A: Short answer questions (all compulsory)
- Section B: Medium answer questions (choice-based)
- Section C: Long answer questions (choice-based)
- Total paper marks across all attempted questions MUST sum to exactly ${marks} marks.`);

  const prompt = `You are a senior examination controller at ${instituteName} with 20+ years of experience setting rigorous, fair university-level question papers.

═══ EXAMINATION BRIEF ═══
Subject:       ${subject}
Semester:      ${semester}
Paper Type:    ${type}
Maximum Marks: ${marks}
Time Allowed:  ${time}
${topics ? `Focus Topics: ${topics}` : ''}

${getSyllabusHint(subject, semester) ? `
═══ SYLLABUS BOUNDARY (MANDATORY) ═══
${getSyllabusHint(subject, semester)}
⚠️ EVERY question MUST come from the topics listed above. Questions outside this syllabus = INVALID.
` : ''}

═══ PAPER STRUCTURE ═══
${formatRequirement}

═══ QUALITY REQUIREMENTS ═══

1. BLOOM'S TAXONOMY DISTRIBUTION:
   - Section A (Short): Knowledge + Understanding level (recall, define, state, calculate basic)
   - Section B (Medium): Application + Analysis level (solve, derive, prove, compare)
   - Section C (Long): Synthesis + Evaluation level (design, analyze complex problems, multi-step derivations)

2. COMPUTATIONAL RIGOR:
   - EVERY question MUST be a concrete problem with specific numerical values, functions, equations, or data.
   - Do NOT ask "explain", "define", or "describe" as standalone questions — these are FORBIDDEN.
   - Each question must require the student to COMPUTE, DERIVE, PROVE, or SOLVE something.
   - Include specific matrices, equations, probability values, or datasets in every question.

3. MATHEMATICAL FORMATTING:
   MATRICES — Use clean grid layout, NEVER Python arrays:
   "If A =
   [  1  -1   3 ]
   [  2   0   4 ]
   find the rank."
   
   PIECEWISE FUNCTIONS — Use box-drawing characters:
             ┌ 0   ;      x <= 0
   F(x) =   { x/2 ;  0 < x < 1
             └ 1   ;      x >= 1

4. MARK VALIDATION (CRITICAL):
   - Total marks a student can attempt MUST equal EXACTLY ${marks}.
   - Each section's marks must add up correctly.
   - State "Attempt any N" clearly where choice is given.

5. VARIETY & COVERAGE:
   - Spread questions across ALL major syllabus units — do NOT cluster on 1-2 topics.
   - No two questions should test the same concept.

6. ANTI-HALLUCINATION:
   - Use ONLY standard formulas and concepts from the subject's established curriculum.
   - Do NOT invent theorems, cite fake researchers, or create non-existent formulas.
   - All numerical values must produce clean, solvable answers (no irrational/infinite results).

${hasReferences ? `
═══ REFERENCE PAPERS FROM FACULTY ═══
The following are extracted questions from real ${instituteName} exam papers for this subject.
Use these to calibrate DIFFICULTY LEVEL, TOPIC COVERAGE, and QUESTION STYLE.

RULES:
- MATCH the difficulty and style of reference questions
- MATCH the same syllabus areas visible in references
- CREATE NEW questions with DIFFERENT specific values/numbers
- NEVER copy any question verbatim
- If reference has matrix problems → generate similar matrix problems with different matrices
- If reference has integration → generate integration with different functions

REFERENCES:
---
${referenceTexts.join('\n\n---\n\n')}
---
` : `
═══ NO REFERENCE PAPERS ═══
Generate questions based on the standard ${instituteName} syllabus for "${subject}" Semester ${semester}.
Ensure difficulty is appropriate for a ${type === 'MST' ? 'mid-semester' : 'final'} examination.
`}

═══ OUTPUT FORMAT ═══
Return ONLY valid JSON (no markdown fences, no explanation text):
{
  "subjectName": "${subject}",
  "semester": "${semester}",
  "type": "${type}",
  "totalMarks": ${marks},
  "timeAllowed": "${time}",
  "topicsCovered": ["topic1", "topic2", "topic3"],
  "generatedBy": "AI",
  "sections": [
    {
      "title": "Section A",
      "description": "Attempt all questions. (N x M = X marks)",
      "questions": [
        { "id": "A1", "text": "Complete question text with all data needed to solve", "marks": 2 }
      ]
    }
  ]
}

FINAL CHECK before outputting: Verify that sum of all attempted marks = ${marks} exactly.`;


  // Call Gemini directly via SDK (works in both local dev and Vercel production)
  try {
    const text = await callGeminiDirect(prompt);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in Gemini response. Raw: ' + text.slice(0, 200));
    const paper = JSON.parse(jsonMatch[0]) as GeneratedPaper;
    paper.generatedBy = 'AI';
    return paper;
  } catch (e: any) {
    const msg = e?.message || String(e);
    console.warn('[PaperGenerator] Gemini failed, using template fallback. Reason:', msg.slice(0, 120));

    // For quota/rate limit errors — retry once after a short delay
    if (msg.includes('429') || msg.includes('quota') || msg.includes('RESOURCE_EXHAUSTED')) {
      console.info('[PaperGenerator] Quota hit — retrying after 5 seconds…');
      try {
        await new Promise(res => setTimeout(res, 5000));
        const retryText = await callGeminiDirect(prompt);
        const retryMatch = retryText.match(/\{[\s\S]*\}/);
        if (!retryMatch) throw new Error('No JSON in retry response');
        const retryPaper = JSON.parse(retryMatch[0]) as GeneratedPaper;
        retryPaper.generatedBy = 'AI';
        return retryPaper;
      } catch {
        console.warn('[PaperGenerator] Retry also failed, using template fallback');
        return generateTemplatePaper(subject, semester, (type === 'MST' ? 'MST' : 'Final'), topics);
      }
    }

    // For other errors, throw with a helpful message
    throw new Error(
      msg.includes('401') || msg.includes('API_KEY')
        ? 'Invalid Gemini API key. Please check your .env file.'
        : msg.includes('404') || msg.includes('model')
          ? 'Gemini model unavailable on this API key tier.'
          : `Gemini error: ${msg.slice(0, 200)}`
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Re-analyze existing papers that have an empty textFingerprint
// ─────────────────────────────────────────────────────────────────────────────

export interface ReanalyzeProgress {
  total: number;
  done: number;
  currentTitle: string;
  errors: string[];
}

/**
 * Finds uploaded (non-AI-generated) question papers that have an empty
 * textFingerprint, downloads each file from Cloudinary, sends it to Gemini
 * Vision to extract question text, and patches the Firestore document.
 *
 * Papers that already have a textFingerprint with 50+ chars are SKIPPED.
 * Optionally pass a subjectFilter to only scan papers for a specific subject.
 *
 * @param apiKey       - VITE_GEMINI_API_KEY
 * @param subjectFilter - if provided, only scan papers for this subject name
 * @param onProgress   - optional callback invoked after each paper is processed
 */
export async function reanalyzePapersWithoutFingerprints(
  _apiKey?: string,
  subjectFilter?: string,
  onProgress?: (p: ReanalyzeProgress) => void,
): Promise<ReanalyzeProgress> {
  const progress: ReanalyzeProgress = { total: 0, done: 0, currentTitle: '', errors: [] };

  // Find all papers and filter in memory to avoid Firestore query limitations on missing fields
  const snap = await getDocs(collection(db, 'questionPapers'));

  const needsAnalysis = snap.docs.filter(d => {
    const data = d.data();
    // Skip AI-generated papers
    if (data.isAIGenerated === true) return false;
    // If a subject filter is provided, only process matching papers
    if (subjectFilter && data.subjectName !== subjectFilter) return false;
    // Skip papers that already have a good fingerprint (already analyzed)
    const fp = data.textFingerprint as string | undefined;
    return !fp || fp.trim().length < 50;
  });

  progress.total = needsAnalysis.length;
  onProgress?.({ ...progress });

  if (needsAnalysis.length === 0) return progress;

  let isFirst = true;
  for (const paperDoc of needsAnalysis) {
    if (!isFirst) {
      // Wait 5 seconds between papers to avoid hitting rate limits
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
    isFirst = false;

    const data = paperDoc.data();
    const title = (data.title as string) || paperDoc.id;
    progress.currentTitle = title;
    onProgress?.({ ...progress });

    try {
      const fileUrl = data.fileUrl as string;
      if (!fileUrl) {
        progress.errors.push(`${title}: no fileUrl`);
        progress.done++;
        onProgress?.({ ...progress });
        continue;
      }

      // Download the file as a Blob (with timeout via AbortController)
      const fileController = new AbortController();
      const fileTimeout = setTimeout(() => fileController.abort(), 120000);
      let res;
      try {
        res = await fetch(fileUrl, { signal: fileController.signal });
      } finally {
        clearTimeout(fileTimeout);
      }

      if (!res.ok) throw new Error(`HTTP ${res.status} fetching file`);
      const blob = await res.blob();

      // Convert to base64
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload  = () => resolve((reader.result as string).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });

      const mimeType = (blob.type || 'application/pdf') as 'image/jpeg' | 'image/png' | 'application/pdf';

      const extractPrompt = `You are an expert academic paper analyzer specializing in Indian university examination papers.

Analyze this question paper document and extract ALL information.

Return ONLY valid JSON (no markdown, no extra text):
{
  "extractedText": "<every question text concatenated verbatim, separated by newlines>",
  "detectedTopics": ["<topic1>", "<topic2>", "<topic3>"],
  "questionCount": <integer: total number of questions detected>,
  "detectedSubject": "<subject name>",
  "sectionBreakdown": "<e.g. Section A: 10x2=20, Section B: 5x5=25, Section C: 3x10=15>",
  "difficultyLevel": "<easy|medium|hard|mixed>"
}

Rules:
- Include EVERY question exactly as written — do not summarize or paraphrase
- extractedText should be a long string with all questions joined with newlines
- Detect the subject from the paper header or question content
- Count ALL questions including sub-parts (a, b, c count as separate questions)
- If the document is blurry or unreadable, include whatever text IS visible`;


      // Call Gemini directly via SDK (no proxy needed)
      let responseText = '';
      let retries = 3;
      let delayMs = 6000;
      while (retries > 0) {
        try {
          responseText = await callGeminiDirect([
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType, data: base64 } },
                { text: extractPrompt },
              ],
            },
          ]);
          break;
        } catch (geminiErr: any) {
          const errStr = geminiErr?.message || String(geminiErr);
          const is429 = errStr.includes('429') || errStr.includes('quota') || errStr.includes('RESOURCE_EXHAUSTED') || errStr.includes('limit');
          if (is429 && retries > 1) {
            console.warn(`[PaperGenerator] Quota exceeded for "${title}". Retrying in ${delayMs / 1000}s...`);
            await new Promise(resolve => setTimeout(resolve, delayMs));
            retries--;
            delayMs *= 1.5;
          } else {
            throw geminiErr;
          }
        }
      }

      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('No JSON in Gemini response');

      const parsed = JSON.parse(jsonMatch[0]);
      const extractedText = (parsed.extractedText as string) || '';

      if (extractedText.length < 30) {
        throw new Error('Extracted text too short — document may be unreadable');
      }

      // Patch the Firestore document
      await updateDoc(doc(db, 'questionPapers', paperDoc.id), {
        textFingerprint: extractedText,
      });

      progress.done++;
      onProgress?.({ ...progress });

    } catch (err: any) {
      const msg = err?.message || String(err);
      progress.errors.push(`${title}: ${msg.slice(0, 80)}`);
      progress.done++;
      onProgress?.({ ...progress });
    }
  }

  return progress;
}
