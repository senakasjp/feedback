<script lang="ts">
	import { invoke } from '@tauri-apps/api/core'
	import { getDynamicColor, getGradeColor } from './colorUtils.js'
import { generateCSVContent } from './printUtils.js'
import { buildHiddenColumnSet, isColumnHidden, normalizeColumnLabel } from '../utils/exportColumns.js'
	import { debugLog } from '../utils/debug.js'
	import { getAssessmentForMarking } from '../utils/rubricMarks.js'
	import { parseMark, getAssessmentMaximum, getMarkSummary, getGradeInfo, DEFAULT_GRADE_RANGES } from '../utils/markingRules.js'
	import jsPDF from 'jspdf'
	const console = { ...globalThis.console, log: debugLog, info: debugLog }

  // Types
  type Assessment = {
    id: string;
    name: string;
    topics?: Topic[];
    categories?: Category[];
    weight?: number;
    headerPhoto?: string;
    knowledgeAreas?: string[];
    totalMarks?: number;
    markingMode?: string;
    percentageRanges?: any[];
  }

  type Topic = {
    id: string;
    name: string;
  }

  type Category = {
    id: string;
    name: string;
    description?: string;
    allocatedMarks?: number;
  }

  type Student = {
    id: string;
    name: string;
    studentId?: string;
    displayName?: string;
    photo?: string;
    image?: string;
  }

  type Evaluation = {
    studentId?: string;
    assessmentId?: string;
    paragraphs?: any[];
    selectedParagraphs?: any[];
    studentName?: string;
    studentImage?: string;
    categoryMarks?: Record<string, any>;
    manualTotalMarks?: string;
    savedAt?: string;
  }

  type StudentSummaryCache = {
    marksByStudent: Record<string, Record<string, any>>;
    weightedByStudent: Record<string, Record<string, any>>;
    summaryByStudent: Record<string, any>;
    gradeByStudent: Record<string, string>;
    maxRawMarksByAssessment: Record<string, number | null>;
  }

  // Props
  let { 
    assessments = [], 
    students = [],
    subjectName = 'Unknown Subject',
    subjectId = '',
    onSelectAssessment, 
    onAssessmentSelect,
    onUpdateAssessments,
    onUpdateAssessment,
    onDeleteAssessment,
    onBack,
		showAddAssessment = false,
		newAssessmentName = '',
		onAddAssessment,
		addCheckboxDebug = () => {}
  }: {
    assessments?: Assessment[];
    students?: Student[];
    subjectName?: string;
    subjectId?: string;
    onSelectAssessment?: (assessment: Assessment) => void;
    onAssessmentSelect?: (assessment: Assessment) => void;
    onUpdateAssessments?: (assessments: Assessment[]) => void;
    onUpdateAssessment?: (assessment: Assessment) => void;
    onDeleteAssessment?: (assessment: Assessment) => void;
    onBack?: () => void;
		showAddAssessment?: boolean;
		newAssessmentName?: string;
		onAddAssessment?: (name: string) => void;
		addCheckboxDebug?: (message: string) => void;
  } = $props()

	const gradeBands = [...DEFAULT_GRADE_RANGES].reverse().map(range => ({
		grade: range.grade,
		rangeLabel: `${range.lowerPercentage}-${range.upperPercentage === 100 ? '' : '<'}${range.upperPercentage}%`
	}));

	// ID helpers
	function generateAssessmentId(): string {
		if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
			return crypto.randomUUID();
		}
		return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
	}

	function generateParagraphId(index: number): string {
		return `para-${Date.now()}-${Math.random().toString(16).slice(2)}-${index}`;
	}

  // Local state
	let showDeleteConfirm = $state(false);
	let assessmentToDelete = $state(null);
	let showStudentDeleteConfirm = $state(false);
	let studentToDelete = $state(null);
	let localNewAssessmentName = $state('');
	let studentEvaluations: Record<string, Record<string, Evaluation>> = $state({}); // Store student evaluation data
	let studentsWithMarks = $state([]); // Students who have marks for this subject
	let lastEvaluationLoadSignature = '';
	let evaluationLoadRequestId = 0;
	let editingWeight = $state({}); // Track which weight is being edited
	let tempWeightValue = $state(''); // Temporary value while editing
	let hiddenColumnsInput = $state('');
	let hiddenColumnsSet = $derived(buildHiddenColumnSet(hiddenColumnsInput));
	let studentSummaryCache = $derived.by(() => buildStudentSummaryCache());
	// Table filter. Total and Final Grade use only the ticked assessments.
	let hiddenTableAssessmentIds = $state<string[]>([]);
	let tableAssessments = $derived(assessments.filter((a) => !hiddenTableAssessmentIds.includes(a.id)));
	// Excluded students stay in the subject and keep their marks; they only leave the table and exports.
	let excludedStudentIds = $state<string[]>([]);
	let excludedStudents = $derived(studentsWithMarks.filter((s) => excludedStudentIds.includes(s.id)));
	// Students in the table, PDF and CSV: not excluded, and marked in at least one shown assessment.
	let resultStudents = $derived(
		studentsWithMarks.filter(
			(s) => !excludedStudentIds.includes(s.id) && tableAssessments.some((a) => getStudentMarks(s.id, a.id)?.hasMarks)
		)
	);
	let showAssessmentDropdown = $state(false);
	let assessmentDropdownContainer = $state<HTMLElement | null>(null);
	// Names the picked assessments when the table is filtered.
	let tableAssessmentNames = $derived(
		tableAssessments.length === assessments.length
			? ''
			: tableAssessments.length === 0
				? 'No assessments selected'
				: tableAssessments.map((a) => a.name).join(', ')
	);

	// Remember the ticked assessments and excluded students per subject.
	let viewPrefsLoadedFor = '';
	$effect(() => {
		const key = `marks-table-view-${subjectId}`;
		let saved: { hiddenAssessmentIds?: string[]; excludedStudentIds?: string[] } = {};
		try {
			saved = JSON.parse(localStorage.getItem(key) || '{}');
		} catch {
			saved = {};
		}
		hiddenTableAssessmentIds = Array.isArray(saved.hiddenAssessmentIds) ? saved.hiddenAssessmentIds : [];
		excludedStudentIds = Array.isArray(saved.excludedStudentIds) ? saved.excludedStudentIds : [];
		viewPrefsLoadedFor = String(subjectId);
	});
	$effect(() => {
		const value = JSON.stringify({ hiddenAssessmentIds: hiddenTableAssessmentIds, excludedStudentIds });
		if (viewPrefsLoadedFor !== String(subjectId)) return;
		try {
			localStorage.setItem(`marks-table-view-${subjectId}`, value);
		} catch {
			// Storage unavailable: the view still works, it just is not remembered.
		}
	});

	// Why an assessment can never give a %: set-up problems, not student marks.
	function getAssessmentSetupIssue(assessment): string {
		const setup = getMarkSummary(getAssessmentForMarking(assessment), {});
		if (setup.maximum === null) return 'No total marks set for this assessment.';
		if (setup.allocationMismatch) {
			const allocated = (assessment.categories || []).reduce((sum, c) => sum + (parseMark(c.allocatedMarks) ?? 0), 0);
			return `Category allocations add up to ${allocated}, but total marks is ${assessment.totalMarks}.`;
		}
		if (!(parseMark(assessment.weight) > 0)) return 'No weight set for this assessment.';
		return '';
	}

	function getNotCalculatedReason(assessment, marks): string {
		const setupIssue = getAssessmentSetupIssue(assessment);
		if (setupIssue) return setupIssue;
		if (!marks?.hasMarks) return 'No marks entered.';
		if (marks.invalidCategories?.length) return `Invalid mark in: ${marks.invalidCategories.join(', ')}.`;
		if (marks.maximum !== null && marks.total > marks.maximum) return `Total ${marks.total} is above the maximum ${marks.maximum}.`;
		const unmarked = (getAssessmentForMarking(assessment).categories || [])
			.filter((c) => (parseMark(c.allocatedMarks) > 0 || c.markingMode === 'fixed') && parseMark(marks.categoryMarks?.[c.name]) === null)
			.map((c) => c.name);
		return unmarked.length ? `No mark yet in: ${unmarked.join(', ')}.` : 'Some categories have no mark yet.';
	}

	function toggleTableAssessment(assessmentId: string, show: boolean) {
		hiddenTableAssessmentIds = show
			? hiddenTableAssessmentIds.filter((id) => id !== assessmentId)
			: [...hiddenTableAssessmentIds, assessmentId];
	}

	// Print columns: grouped, ticked = printed. Only assessments shown in the table are listed.
	let exportColumnGroups = $derived([
		{
			title: 'Student',
			options: [
				{ id: 'column-number', label: '#', text: 'Row number', aliases: ['#', 'number', 'row'] },
				{ id: 'column-student-name', label: 'Student Name', text: 'Student name', aliases: ['student name', 'student'] },
				{ id: 'column-student-id', label: 'Student ID', text: 'Student ID', aliases: ['student id', 'id'] }
			]
		},
		...tableAssessments.map((assessment) => ({
			title: assessment.name,
			options: [
				{
					id: `column-${assessment.id}-marks`,
					label: `${assessment.name} (Marks)`,
					text: 'Marks',
					aliases: [`${assessment.name} (marks)`]
				},
				{
					id: `column-${assessment.id}-weight`,
					label: `${assessment.name} (${assessment.weight ?? 0}%)`,
					text: `Weighted (${assessment.weight ?? 0}%)`,
					aliases: [`${assessment.name} (%)`, `${assessment.name} percent`, `${assessment.name} weight`]
				}
			]
		})),
		{
			title: 'Summary',
			options: [
				{ id: 'column-total-percentage', label: 'Total (%)', text: 'Total (%)', aliases: ['total', 'total percent', 'overall total', 'percentage total'] },
				{ id: 'column-final-grade', label: 'Final Grade', text: 'Final Grade', aliases: ['final grade', 'grade'] }
			]
		}
	]);
	let exportColumnOptions = $derived(exportColumnGroups.flatMap((group) => group.options));
	// What PDF and CSV actually hide: unticked print columns plus assessments filtered out of the table.
	let exportHiddenSet = $derived.by(() => {
		const set = new Set(hiddenColumnsSet);
		assessments
			.filter((a) => hiddenTableAssessmentIds.includes(a.id))
			.forEach((a) => {
				set.add(normalizeColumnLabel(`${a.name} (Marks)`));
				set.add(normalizeColumnLabel(`${a.name} (%)`));
			});
		return set;
	});
	let printedColumnCount = $derived(
		exportColumnOptions.filter((column) => !isColumnHidden(hiddenColumnsSet, column.label, column.aliases)).length
	);

	function setAllPrintColumns(print: boolean) {
		hiddenColumnsInput = print ? '' : exportColumnOptions.map((column) => column.label).join(', ');
	}
	let showColumnDropdown = $state(false);
	let columnDropdownContainer = $state<HTMLElement | null>(null);

	function getHiddenColumnsMap() {
		const map = new Map<string, string>();
		if (!hiddenColumnsInput) {
			return map;
		}

		hiddenColumnsInput
			.split(',')
			.map(entry => entry.trim())
			.filter(Boolean)
			.forEach(entry => {
				map.set(normalizeColumnLabel(entry), entry);
			});

		return map;
	}

	function handleColumnCheckboxChange(columnLabel: string, hideColumn: boolean) {
		const normalizedLabel = normalizeColumnLabel(columnLabel);
		const entries = getHiddenColumnsMap();

		if (hideColumn) {
			entries.set(normalizedLabel, columnLabel);
		} else {
			entries.delete(normalizedLabel);
		}

		hiddenColumnsInput = Array.from(entries.values()).join(', ');
	}

	function toggleColumnDropdown(event: MouseEvent) {
		event.stopPropagation();
		showColumnDropdown = !showColumnDropdown;
	}

	function closeColumnDropdown() {
		showColumnDropdown = false;
	}

	$effect(() => {
		function handleDocumentClick(event: MouseEvent) {
			if (!showColumnDropdown || !columnDropdownContainer) {
				return;
			}

			const target = event.target as Node | null;
			if (target && !columnDropdownContainer.contains(target)) {
				closeColumnDropdown();
			}
		}

		document.addEventListener('click', handleDocumentClick);
		return () => document.removeEventListener('click', handleDocumentClick);
	});

	$effect(() => {
		function handleDocumentClick(event: MouseEvent) {
			const target = event.target as Node | null;
			if (showAssessmentDropdown && target && !assessmentDropdownContainer?.contains(target)) {
				showAssessmentDropdown = false;
			}
		}

		document.addEventListener('click', handleDocumentClick);
		return () => document.removeEventListener('click', handleDocumentClick);
	});

	// Duplicate assessment state
	let showDuplicateDialog = $state(false);
	let assessmentToDuplicate = $state(null);
	let duplicateAssessmentName = $state('');
	
	// Student reordering state
	let isReordering = $state(false);
	
	// Notification state
	let showNotification = $state(false);
	let notificationMessage = $state('');

	// Notification Functions
	function showSuccessNotification(message) {
		notificationMessage = message;
		showNotification = true;
		setTimeout(() => {
			showNotification = false;
		}, 3000); // Auto-hide after 3 seconds
	}

	// Functions
	// Ensure all assessments have categories array initialized
  $effect(() => {
    assessments.forEach(assessment => {
      if (!assessment.categories) {
				assessment.categories = [];
			}
		});
	});

	// Load student evaluation data for all students and assessments
	async function loadStudentEvaluations() {
		const requestId = ++evaluationLoadRequestId;
		const evaluations = {};
		const studentsWithData = [];

		for (const student of students) {
			let hasMarksForSubject = false;
			const studentData = {};

			for (const assessment of assessments) {
				try {
					const data = await invoke('read_student_evaluation', { 
						studentId: student.id,
						assessmentId: assessment.id
					});
					
					if (data) {
						const evaluationData = JSON.parse(String(data));
						studentData[assessment.id] = evaluationData;
						
						// Check if student has marks for this assessment
						if (getMarkSummary(getAssessmentForMarking(assessment), evaluationData.categoryMarks || {}).hasMarks) {
							hasMarksForSubject = true;
						}
					}
				} catch (error) {
					// Try localStorage fallback
					try {
						const key = `student-evaluation-${student.id}-${assessment.id}`;
						const data = localStorage.getItem(key);
						if (data) {
							const evaluationData = JSON.parse(data);
							studentData[assessment.id] = evaluationData;
							
							// Check if student has marks for this assessment
							if (getMarkSummary(getAssessmentForMarking(assessment), evaluationData.categoryMarks || {}).hasMarks) {
								hasMarksForSubject = true;
							}
						}
					} catch (localError) {
						// No evaluation data found
					}
				}
			}

			if (Object.keys(studentData).length > 0) {
				evaluations[student.id] = studentData;
			}

			if (hasMarksForSubject) {
				studentsWithData.push(student);
			}
		}

		if (requestId !== evaluationLoadRequestId) {
			return;
		}
		
		studentEvaluations = evaluations;
		studentsWithMarks = studentsWithData;
		
		// Debug logging
		console.log('=== STUDENT EVALUATIONS LOADED ===');
		console.log('Total students:', students.length);
		console.log('Students with marks:', studentsWithData.length);
		console.log('studentsWithMarks:', studentsWithMarks);
		console.log('assessments:', assessments);
	}

	function buildEvaluationLoadSignature() {
		const studentSignature = students
			.map(student => `${student?.id || ''}:${student?.name || ''}:${student?.studentId || ''}`)
			.join('|');
		const assessmentSignature = assessments
			.map(assessment => {
				const categoryCount = Array.isArray(assessment?.categories) ? assessment.categories.length : 0;
				return `${assessment?.id || ''}:${assessment?.name || ''}:${assessment?.weight ?? ''}:${categoryCount}`;
			})
			.join('|');
		return `${subjectId || ''}::${studentSignature}::${assessmentSignature}`;
	}

	// Load evaluations when component mounts or when students/assessments change
  $effect(() => {
		const loadSignature = buildEvaluationLoadSignature();

		if (students.length === 0 || assessments.length === 0) {
			lastEvaluationLoadSignature = loadSignature;
			studentEvaluations = {};
			studentsWithMarks = [];
			return;
		}

		if (loadSignature !== lastEvaluationLoadSignature) {
			lastEvaluationLoadSignature = loadSignature;
			loadStudentEvaluations();
		}
	});

	// Helper function to get marks for a student-assessment combination
	function getStudentMarks(studentId: string, assessmentId: string) {
		return studentSummaryCache.marksByStudent?.[studentId]?.[assessmentId] ?? null;
	}

	// Helper function to calculate weighted marks
	function getWeightedMarks(studentId: string, assessmentId: string) {
		return studentSummaryCache.weightedByStudent?.[studentId]?.[assessmentId] ?? null;
	}

	// Helper function to get the maximum possible raw marks for an assessment
	function getMaxPossibleRawMarks(assessmentId: string): number | null {
		return studentSummaryCache.maxRawMarksByAssessment?.[assessmentId] ?? null;
	}

	// Helper function to calculate grade based on percentage
	function getGrade(percentage: number): string {
		return getGradeInfo(percentage).grade;
	}

	function getFinalSummary(studentId: string) {
		return studentSummaryCache.summaryByStudent?.[studentId] ?? {
			totalWeightedMarks: 0,
			totalWeight: 0,
			percentage: null,
			isComplete: false,
			assessmentsWithMarks: 0
		};
	}

	// Helper function to calculate final weighted grade for a student
	function getFinalGrade(studentId: string): string {
		return studentSummaryCache.gradeByStudent?.[studentId] ?? "N/A";
	}

	function buildStudentSummaryCache(): StudentSummaryCache {
		const markingAssessments = assessments.map(assessment => ({ ...getAssessmentForMarking(assessment), weight: parseMark(assessment.weight) }));
		const marksByStudent = {};
		const weightedByStudent = {};
		const summaryByStudent = {};
		const gradeByStudent = {};
		const maxRawMarksByAssessment = {};
		// Total and Final Grade cover only the assessments ticked in the table (a subject can hold several cohorts).
		const shownIds = new Set(tableAssessments.map(assessment => assessment.id));
		const countsTowardTotal = assessment => shownIds.has(assessment?.id) && Number.isFinite(assessment?.weight) && assessment.weight > 0;
		const weightCarryingAssessments = markingAssessments.filter(countsTowardTotal);
		const weightCarryingCount = weightCarryingAssessments.length;

		for (const assessment of markingAssessments) {
			maxRawMarksByAssessment[assessment.id] = getAssessmentMaximum(assessment);
		}

		for (const student of students) {
			const studentId = student?.id;
			if (!studentId) continue;
			const marksByAssessment = {};
			const weightedByAssessment = {};
			let totalWeightedMarks = 0;
			let totalWeight = 0;
			let hasAnyMarks = false;
			let assessmentsWithMarks = 0;

			for (const assessment of markingAssessments) {
				const assessmentId = assessment?.id;
				if (!assessmentId) continue;
				const evaluation = studentEvaluations?.[studentId]?.[assessmentId];
				const marksResult = evaluation
					? { ...getMarkSummary(assessment, evaluation.categoryMarks || {}), categoryMarks: evaluation.categoryMarks || {} }
					: null;

				marksByAssessment[assessmentId] = marksResult;

				let weightedResult = null;
				if (marksResult?.isComplete && marksResult.percentage !== null && Number.isFinite(assessment.weight) && assessment.weight > 0) {
					const weightedMarks = (marksResult.percentage / 100) * assessment.weight;
					weightedResult = {
						weightedMarks: weightedMarks,
						displayValue: weightedMarks.toFixed(1)
					};
					if (countsTowardTotal(assessment)) {
						totalWeightedMarks += weightedMarks;
						hasAnyMarks = true;
						assessmentsWithMarks += 1;
					}
				}

				if (countsTowardTotal(assessment)) {
					totalWeight += assessment.weight;
				}

				weightedByAssessment[assessmentId] = weightedResult;
			}

			marksByStudent[studentId] = marksByAssessment;
			weightedByStudent[studentId] = weightedByAssessment;

			const isComplete = hasAnyMarks && totalWeight > 0 && assessmentsWithMarks === weightCarryingCount;
			const percentage = isComplete ? (totalWeightedMarks / totalWeight) * 100 : null;
			summaryByStudent[studentId] = {
				totalWeightedMarks,
				totalWeight,
				percentage,
				isComplete,
				assessmentsWithMarks
			};
			gradeByStudent[studentId] = isComplete && percentage !== null ? getGrade(percentage) : "N/A";
		}

		return {
			marksByStudent,
			weightedByStudent,
			summaryByStudent,
			gradeByStudent,
			maxRawMarksByAssessment
		};
	}

	// Print marks table to PDF
	// Print to download PDF function
	function generatePDFReport() {
		console.log('=== GENERATING PDF REPORT ===');
		console.log('studentsWithMarks:', studentsWithMarks.length);
		console.log('assessments:', assessments.length);
		console.log('subjectName:', subjectName);
		console.log('jsPDF available:', typeof jsPDF);
		console.log('jsPDF constructor:', jsPDF);
		
		try {
			console.log('Creating PDF document...');
			const doc = new jsPDF('landscape', 'mm', 'a4');
			console.log('PDF document created successfully:', doc);
			console.log('PDF page size:', doc.internal.pageSize.getWidth(), 'x', doc.internal.pageSize.getHeight());
			
			// Page dimensions
			const pageWidth = doc.internal.pageSize.getWidth();
			const pageHeight = doc.internal.pageSize.getHeight();
			const margin = 15;
			const maxWidth = pageWidth - (margin * 2);
			
			let yPosition = margin;
			
			// Header
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(16);
			doc.text(`${subjectName} - Student Marks Report`, margin, yPosition);
			yPosition += 10;
			
			// Date
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(10);
			const now = new Date();
			const dateStr = now.toLocaleDateString() + ' ' + now.toLocaleTimeString();
			doc.text(`Generated: ${dateStr}`, margin, yPosition);
			yPosition += 15;
			
			// Table headers
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(10);
			
			const headers = ['#', 'Student Name', 'Student ID'];
		assessments.forEach(assessment => {
			headers.push(`${assessment.name} (Marks)`);
				headers.push(`${assessment.name} (Weighted)`);
			});
			headers.push('Final Grade');
			
			// Calculate column widths
			const numColumns = headers.length;
			const colWidth = maxWidth / numColumns;
			
			// Draw table header
			let xPosition = margin;
			headers.forEach((header, index) => {
				// Draw cell background
				doc.setFillColor(240, 240, 240);
				doc.rect(xPosition, yPosition - 5, colWidth, 8, 'F');
				
				// Draw text
				doc.setFont('helvetica', 'bold');
				doc.setFontSize(9);
				doc.text(header, xPosition + 2, yPosition);
				xPosition += colWidth;
			});
			yPosition += 10;
			
			// Table data
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(8);
			
			// Handle empty data case
			if (studentsWithMarks.length === 0) {
				console.log('No students with marks - adding test row');
				const testRow = ['1', 'Test Student', 'TEST001'];
				assessments.forEach(assessment => {
					testRow.push('No marks', 'N/A');
				});
				testRow.push('N/A');
				
				// Draw test row
				xPosition = margin;
				testRow.forEach((cellData) => {
					doc.text(String(cellData), xPosition + 2, yPosition);
					xPosition += colWidth;
				});
				yPosition += 6;
			} else {
				studentsWithMarks.forEach((student, index) => {
				// Check if we need a new page
				if (yPosition > pageHeight - 20) {
					doc.addPage();
					yPosition = margin;
				}
				
				const rowData = [
					(index + 1).toString(),
					student.name,
					student.studentId
				];
				
				assessments.forEach(assessment => {
					const marks = getStudentMarks(student.id, assessment.id);
					const marksValue = marks && marks.hasMarks ? String(marks.total) : 'No marks';
					
					const weighted = getWeightedMarks(student.id, assessment.id);
					const weightedValue = weighted ? weighted.displayValue : 'N/A';
					
					rowData.push(marksValue, weightedValue);
				});
				
				// Add final grade
				const finalGrade = getFinalGrade(student.id);
				rowData.push(finalGrade);
				
				// Draw table row
				xPosition = margin;
				rowData.forEach((cellData, cellIndex) => {
					// Truncate long text
					const maxTextWidth = colWidth - 4;
					let displayText = String(cellData);
					if (doc.getTextWidth(displayText) > maxTextWidth) {
						while (doc.getTextWidth(displayText + '...') > maxTextWidth && displayText.length > 0) {
							displayText = displayText.slice(0, -1);
						}
						displayText += '...';
					}
					
					doc.text(displayText, xPosition + 2, yPosition);
					xPosition += colWidth;
				});
				yPosition += 6;
				});
			}
			
			// Footer
			yPosition += 10;
			doc.setFont('helvetica', 'italic');
			doc.setFontSize(8);
			doc.text(`Total Students: ${studentsWithMarks.length}`, margin, yPosition);
			
			// Save PDF
			const safeSubjectName = (subjectName || 'Unknown-Subject').replace(/[^a-zA-Z0-9]/g, '-');
			const filename = `student-marks-${safeSubjectName}-${now.toISOString().split('T')[0]}.pdf`;
			doc.save(filename);
			return true;
			
    } catch (error) {
			console.error('Error generating PDF:', error);
			throw error;
		}
	}

	// Print to download using the same approach as feedback page
	function handlePrintToDownload() {
		// Check if we have data
		if (resultStudents.length === 0) {
			showSuccessNotification('No students with marks found. Please add student marks first.');
			return;
		}
		
		if (assessments.length === 0) {
			showSuccessNotification('No assessments found. Please add assessments first.');
			return;
		}
		
		// Generate PDF directly without confirmation
		
		// Generate PDF using the same approach as feedback page
		const doc = new jsPDF('landscape', 'mm', 'a4');
		
		// Page dimensions
		const margin = 20;
		const pageWidth = doc.internal.pageSize.getWidth();
		const pageHeight = doc.internal.pageSize.getHeight();
		let yPosition = margin;
		
		// Simple header with light gray background
		doc.setFillColor(248, 249, 250); // Light gray background
		doc.rect(0, 0, pageWidth, 35, 'F'); // Full width header background
		
		// Main title with dark text (same as feedback report)
		doc.setTextColor(0, 0, 0); // Black text
		doc.setFont('helvetica', 'bold');
		doc.setFontSize(10); // Same as feedback report
		doc.text('Student Marks Report', margin, 15);

		// Subtitle
		doc.setFontSize(10); // Same as feedback report
		doc.text('Academic Performance Overview', margin, 25);
		
		// Reset text color and position for content
		doc.setTextColor(0, 0, 0); // Black text
		yPosition = 45;
		
		// Simple info section with word wrapping
		doc.setFont('helvetica', 'normal');
		doc.setFontSize(10);
		
		// Subject and date in two lines
		let subjectText = '';
		let dateText = '';
		if (subjectName) {
			subjectText = `Subject: ${subjectName}`;
		}
		dateText = `Date: ${new Date().toLocaleDateString()}`;
		
		// Display subject and date in two lines
		const maxWidth = pageWidth - (margin * 2);
		
		// Subject line
		if (subjectText) {
			const subjectLines = doc.splitTextToSize(subjectText, maxWidth);
			subjectLines.forEach((line, index) => {
				doc.text(line, margin, yPosition + (index * 5));
			});
			yPosition += (subjectLines.length * 5);
		}
		
		// Date line
		if (dateText) {
			const dateLines = doc.splitTextToSize(dateText, maxWidth);
			dateLines.forEach((line, index) => {
				doc.text(line, margin, yPosition + (index * 5));
			});
			yPosition += (dateLines.length * 5);
		}

		if (tableAssessmentNames) {
			const assessmentLines = doc.splitTextToSize(`Assessments: ${tableAssessmentNames}`, maxWidth);
			assessmentLines.forEach((line, index) => {
				doc.text(line, margin, yPosition + (index * 5));
			});
			yPosition += (assessmentLines.length * 5);
		}

		yPosition += 10;
		
		// Build export columns with hide support
		const availableWidth = pageWidth - (margin * 2);
		const hiddenColumns = exportHiddenSet;

		// Calculate the longest student name to size the name column appropriately
		const longestName = resultStudents.reduce((longest, student) => {
			const name = student.name || '';
			return name.length > longest.length ? name : longest;
		}, '');
		const nameWidth = Math.max(doc.getTextWidth(longestName) + 2, 18); // Trim padding to save space
		const nameRatio = Math.min(nameWidth / availableWidth, 0.18); // Cap at 18% of available width

		const basicColumnBlueprints = [
			{
				header: '#',
				ratio: 0.025,
				aliases: ['#', 'number', 'row'],
				allowWrap: true,
				getValue: (_student, index) => String(index + 1)
			},
			{
				header: 'Student Name',
				ratio: nameRatio,
				aliases: ['student name', 'student'],
				allowWrap: true,
				getValue: (student) => student.name
			},
			{
				header: 'Student ID',
				ratio: 0.08,
				aliases: ['student id', 'id'],
				allowWrap: false,
				getValue: (student) => student.studentId || 'N/A'
			}
		];

		const visibleBasicColumns = basicColumnBlueprints
			.filter((column) => !isColumnHidden(hiddenColumns, column.header, column.aliases || []))
			.map((column) => ({ ...column, width: 0 }));

		const visibleAssessmentColumns = [];
		assessments.forEach((assessment) => {
			const marksHeader = `${assessment.name} (Marks)`;
			if (!isColumnHidden(hiddenColumns, marksHeader, `${assessment.name} (marks)`)) {
				visibleAssessmentColumns.push({
					header: marksHeader,
					allowWrap: true,
					width: 0,
					getValue: (student) => {
						const marks = getStudentMarks(student.id, assessment.id);
						return marks && marks.hasMarks ? String(marks.total) : 'No marks';
					}
				});
			}

			const weightHeader = `${assessment.name} (${assessment.weight}%)`;
			if (!isColumnHidden(hiddenColumns, weightHeader, `${assessment.name} (%)`, `${assessment.name} percent`, `${assessment.name} weight`)) {
				visibleAssessmentColumns.push({
					header: weightHeader,
					allowWrap: true,
					width: 0,
					getValue: (student) => {
						const weighted = getWeightedMarks(student.id, assessment.id);
						return weighted ? weighted.displayValue : 'N/A';
					}
				});
			}
		});

		const includeTotalColumn = !isColumnHidden(hiddenColumns, 'Total (%)', 'total', 'overall total', 'percentage total');
		const includeFinalGrade = !isColumnHidden(hiddenColumns, 'Final Grade', 'grade');
		const totalColumn = includeTotalColumn
			? {
					header: 'Total (%)',
					ratio: 0.06,
					allowWrap: true,
					width: 0,
					getValue: (student) => {
						const summary = getFinalSummary(student.id);
						return summary.isComplete && summary.percentage !== null
							? summary.percentage.toFixed(1)
							: 'N/A';
					}
				}
			: null;
		const finalGradeColumn = includeFinalGrade
			? {
					header: 'Final Grade',
					ratio: 0.06,
					allowWrap: true,
					width: 0,
					getValue: (student) => getFinalGrade(student.id)
				}
			: null;

		const columnConfigs = [
			...visibleBasicColumns,
			...visibleAssessmentColumns,
			...(totalColumn ? [totalColumn] : []),
			...(finalGradeColumn ? [finalGradeColumn] : [])
		];

		if (columnConfigs.length === 0) {
			showSuccessNotification('All export columns are hidden. Please update the hide columns textbox and try again.');
			return;
		}

		// Calculate widths
		let usedWidth = 0;
		visibleBasicColumns.forEach((column) => {
			column.width = availableWidth * column.ratio;
			usedWidth += column.width;
		});

		if (totalColumn) {
			totalColumn.width = availableWidth * totalColumn.ratio;
			usedWidth += totalColumn.width;
		}

		if (finalGradeColumn) {
			finalGradeColumn.width = availableWidth * finalGradeColumn.ratio;
			usedWidth += finalGradeColumn.width;
		}

		const assessmentColumnCount = visibleAssessmentColumns.length;
		const remainingWidth = Math.max(availableWidth - usedWidth, 0);
		const assessmentColumnWidth = assessmentColumnCount > 0 ? remainingWidth / assessmentColumnCount : 0;

		visibleAssessmentColumns.forEach((column) => {
			column.width = assessmentColumnWidth;
		});

		// Prepare headers with wrapping support
		let maxHeaderHeight = 8;
		const headerLines = columnConfigs.map((column) => {
			const headerWidth = Math.max(column.width - 4, 20);
			const lines = doc.splitTextToSize(column.header, headerWidth);
			maxHeaderHeight = Math.max(maxHeaderHeight, lines.length * 4);
			return lines;
		});

		const headerHeight = Math.max(15, maxHeaderHeight + 6);

		const drawHeaderRow = () => {
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(9);
			doc.setFillColor(248, 249, 250);
			doc.rect(margin, yPosition - 5, availableWidth, headerHeight, 'F');

			let xPosition = margin;
			headerLines.forEach((lines, index) => {
				doc.text(lines, xPosition + 2, yPosition + 2);
				xPosition += columnConfigs[index].width;
			});

			doc.setTextColor(0, 0, 0);
			yPosition += headerHeight + 5;
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(9);
		};

		drawHeaderRow();
		
		// Check if table fits on current page, if not start on new page
		const estimatedRowHeight = 8; // Estimated height per student row
		const rowsPerPage = Math.floor((pageHeight - yPosition - margin) / estimatedRowHeight);
		
		if (resultStudents.length > rowsPerPage && yPosition > pageHeight - 100) {
			doc.addPage();
			yPosition = margin + 50; // Start with some space for header info
			
			// Redraw subject and date on new page
			if (subjectText) {
				const subjectLines = doc.splitTextToSize(subjectText, maxWidth);
				subjectLines.forEach((line, index) => {
					doc.text(line, margin, yPosition + (index * 5));
				});
				yPosition += (subjectLines.length * 5);
			}
			
			if (dateText) {
				const dateLines = doc.splitTextToSize(dateText, maxWidth);
				dateLines.forEach((line, index) => {
					doc.text(line, margin, yPosition + (index * 5));
				});
				yPosition += (dateLines.length * 5);
			}
			
			yPosition += 10;
			
			drawHeaderRow();
		}
		
		// Add table data (same as feedback report)
		doc.setFont('helvetica', 'normal');
		doc.setFontSize(9); // Smaller font for compact table
		
		resultStudents.forEach((student, index) => {
			// Check if we need a new page for each row
			if (yPosition > pageHeight - 30) {
				doc.addPage();
				yPosition = margin + 50; // Start with some space for header info
				
				// Redraw subject and date on new page
				if (subjectText) {
					const subjectLines = doc.splitTextToSize(subjectText, maxWidth);
					subjectLines.forEach((line, index) => {
						doc.text(line, margin, yPosition + (index * 5));
					});
					yPosition += (subjectLines.length * 5);
				}
				
				if (dateText) {
					const dateLines = doc.splitTextToSize(dateText, maxWidth);
					dateLines.forEach((line, index) => {
						doc.text(line, margin, yPosition + (index * 5));
					});
					yPosition += (dateLines.length * 5);
				}
				
				yPosition += 10;
				
				drawHeaderRow();
			}
			
			const rowData = columnConfigs.map((column) => column.getValue(student, index));
			
			// Draw row data with proper column widths
			let xPosition = margin;
			let maxCellHeight = 6; // Default row height
			
			rowData.forEach((cellData, cellIndex) => {
				const column = columnConfigs[cellIndex];
				let displayText = String(cellData ?? '');
				const currentColWidth = column.width;
				const cellLines = doc.splitTextToSize(displayText, Math.max(currentColWidth - 4, 10));

				if (column.allowWrap) {
					doc.text(cellLines, xPosition + 2, yPosition);
					if (cellLines.length > 1) {
						maxCellHeight = Math.max(maxCellHeight, cellLines.length * 4);
					}
				} else {
					doc.text(cellLines[0] || '', xPosition + 2, yPosition);
				}

				xPosition += currentColWidth;
			});
			yPosition += maxCellHeight;
		});
		
		// Add grade distribution table - check if it fits on current page
		yPosition += 8; // Reduced spacing for compactness
		
		// Check if grade distribution fits on current page
		if (yPosition > pageHeight - 80) {
			doc.addPage();
			yPosition = margin + 20;
			
			// Redraw subject and date on new page
			if (subjectText) {
				const subjectLines = doc.splitTextToSize(subjectText, maxWidth);
				subjectLines.forEach((line, index) => {
					doc.text(line, margin, yPosition + (index * 5));
				});
				yPosition += (subjectLines.length * 5);
			}
			
			if (dateText) {
				const dateLines = doc.splitTextToSize(dateText, maxWidth);
				dateLines.forEach((line, index) => {
					doc.text(line, margin, yPosition + (index * 5));
				});
				yPosition += (dateLines.length * 5);
			}
			
			yPosition += 15;
		}
		
		// Calculate grade distribution - include all grades even if 0 students
		const gradeDistribution: Record<string, number> = {};
		const allPossibleGrades = gradeBands.map(band => band.grade);
		
		// Grade ranges mapping
		const gradeRanges = Object.fromEntries(gradeBands.map(band => [band.grade, band.rangeLabel]));
		
		// Initialize all grades with 0
		allPossibleGrades.forEach(grade => {
			gradeDistribution[grade] = 0;
		});
		
		// Count actual grades (exclude N/A)
		resultStudents.forEach(student => {
			const finalGrade = getFinalGrade(student.id);
			if (finalGrade && finalGrade !== 'N/A' && allPossibleGrades.includes(finalGrade)) {
				gradeDistribution[finalGrade] = (gradeDistribution[finalGrade] || 0) + 1;
			}
		});
		
		// Add grade distribution header (compact)
		doc.setFont('helvetica', 'bold');
		doc.setFontSize(9); // Smaller font for compactness
		doc.setTextColor(0, 0, 0);
		doc.text('Grade Distribution Summary', margin, yPosition);
		yPosition += 5; // Reduced spacing
		
		// Create grade distribution table (always show all grades)
		if (true) { // Always show the table
			// Table headers (compact)
			doc.setFont('helvetica', 'bold');
			doc.setFontSize(9); // Smaller font for compactness

			// Grade distribution table background (match table size)
			// Calculate actual table width based on column positioning
			// Grade: margin+3, Count: margin+35, Percentage: margin+70, Range: margin+105
			// Table ends after "Range" text which is around margin+140
			const gradeTableWidth = 145; // Width from margin to end of last column
			
			doc.setFillColor(248, 249, 250);
			doc.rect(margin, yPosition - 1, gradeTableWidth, 4, 'F'); // Match table row height

			// Headers (distributed positioning across 4 columns)
			doc.text('Grade', margin + 3, yPosition + 1); // Left aligned
			doc.text('Count', margin + 35, yPosition + 1); // Second column
			doc.text('Percentage %', margin + 70, yPosition + 1); // Third column
			doc.text('Range', margin + 115, yPosition + 1); // Fourth column (right aligned)

			yPosition += 4; // Match table row spacing
			
			// Grade distribution data (compact)
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(9); // Smaller font for compactness

			// Calculate total students with actual grades (exclude N/A)
			const totalStudents = Object.values(gradeDistribution).reduce((sum, count) => sum + count, 0);

			// Use predefined grade order for consistent display
			const sortedGrades = allPossibleGrades;

			sortedGrades.forEach(grade => {
				const count = gradeDistribution[grade];
				const percentage = totalStudents > 0 ? ((count / totalStudents) * 100).toFixed(1) : '0.0';
				const range = gradeRanges[grade] || 'N/A';

				doc.text(grade, margin + 3, yPosition + 1); // Left aligned
				doc.text(count.toString(), margin + 35, yPosition + 1); // Second column
				doc.text(`${percentage}%`, margin + 70, yPosition + 1); // Third column
				doc.text(range, margin + 115, yPosition + 1); // Fourth column (right aligned)

				yPosition += 4; // Reduced row spacing
			});
		} else {
			doc.setFont('helvetica', 'normal');
			doc.setFontSize(9); // Smaller font for compactness
			doc.setTextColor(108, 117, 125);
			doc.text('No final grades available', margin, yPosition);
			yPosition += 4; // Reduced spacing
		}
		
		// Simple footer (same as feedback report)
		yPosition += 8; // Reduced spacing for compactness
		doc.setFont('helvetica', 'italic');
		doc.setFontSize(10); // Same as feedback report
		doc.setTextColor(108, 117, 125); // Gray text
		doc.text(`${new Date().toLocaleDateString()}`, margin, yPosition);
		
		// Save PDF
		const safeSubjectName = (subjectName || 'Unknown-Subject').replace(/[^a-zA-Z0-9]/g, '-');
		const filename = `student-marks-${safeSubjectName}-${new Date().toISOString().split('T')[0]}.pdf`;
		doc.save(filename);
		
		showSuccessNotification('PDF generated and downloaded successfully!');
	}

	// CSV Export confirmation modal state
	let showCSVExportModal = $state(false);
	let csvExportConfirmed = $state(false);

	// Export marks to CSV using Tauri native file system
	async function exportToCSV() {
		// Show immediate notification to test if function is called
		showSuccessNotification('CSV Export function called!');
		addCheckboxDebug('🔄 CSV Export: Starting export process');
		
		console.log('🔄 CSV Export: Starting export process');
		console.log('📊 CSV Export: Data check -', {
			resultStudents: resultStudents.length,
			assessments: assessments.length,
			subjectName: subjectName
		});
		
		addCheckboxDebug(`📊 CSV Export: Data check - Students: ${resultStudents.length}, Assessments: ${assessments.length}, Subject: ${subjectName}`);
		
		// Reset confirmation state and show modal
		csvExportConfirmed = false;
		showCSVExportModal = true;
	}

	// Handle CSV export confirmation
	async function confirmCSVExport() {
		showCSVExportModal = false;
		csvExportConfirmed = true;
		
		console.log('✅ CSV Export: User confirmed export');
		addCheckboxDebug('✅ CSV Export: User confirmed export');
		
		await performCSVExport();
	}

	// Cancel CSV export
	function cancelCSVExport() {
		showCSVExportModal = false;
		csvExportConfirmed = false;
		
		console.log('❌ CSV Export: User cancelled export');
		addCheckboxDebug('❌ CSV Export: User cancelled export');
	}

	// Perform the actual CSV export
	async function performCSVExport() {
		try {
			console.log('🔄 CSV Export: Generating CSV content...');
			addCheckboxDebug('🔄 CSV Export: Generating CSV content...');
			
			const csvContent = generateCSVContent(
				resultStudents,
				assessments,
				getStudentMarks,
				getWeightedMarks,
				getFinalGrade,
				getFinalSummary,
				exportHiddenSet
			);

			console.log('📄 CSV Export: Generated content length:', csvContent.length);
			console.log('📄 CSV Export: Content preview:', csvContent.substring(0, 200) + '...');
			addCheckboxDebug(`📄 CSV Export: Generated content length: ${csvContent.length}`);
			addCheckboxDebug(`📄 CSV Export: Content preview: ${csvContent.substring(0, 100)}...`);

			if (!csvContent) {
				console.log('❌ CSV Export: No content generated');
				addCheckboxDebug('❌ CSV Export: No content generated');
				if (resultStudents.length === 0 || assessments.length === 0) {
					showSuccessNotification('No data to export');
				} else {
					showSuccessNotification('All export columns are hidden. Please update the hide columns textbox and try again.');
				}
				return;
			}

			// Try Tauri first (desktop app)
			try {
				console.log('🔄 CSV Export: Attempting Tauri file save...');
				addCheckboxDebug('🔄 CSV Export: Attempting Tauri file save...');
				
				const filePath = await invoke('export_csv_file', { 
					content: csvContent, 
					subjectName: subjectName || 'Unknown-Subject' 
				});
				
				console.log('✅ CSV Export: Tauri save successful:', filePath);
				addCheckboxDebug(`✅ CSV Export: Tauri save successful: ${filePath}`);
				showSuccessNotification(`CSV file saved successfully to: ${filePath}`);
			} catch (tauriError) {
				console.log('⚠️ CSV Export: Tauri failed, falling back to browser:', tauriError);
				addCheckboxDebug(`⚠️ CSV Export: Tauri failed, falling back to browser: ${tauriError.message}`);
				
				// Fallback to browser download for web development
				const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
				const link = document.createElement('a');
				const url = URL.createObjectURL(blob);
				link.setAttribute('href', url);
				
				// Generate filename with current date
				const now = new Date();
				const dateStr = now.toISOString().split('T')[0]; // YYYY-MM-DD format
				const safeSubjectName = (subjectName || 'Unknown-Subject').replace(/[^a-zA-Z0-9]/g, '-'); // Replace special chars with dashes
				link.setAttribute('download', `student-marks-${safeSubjectName}-${dateStr}.csv`);
				
				link.style.visibility = 'hidden';
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				
				console.log('✅ CSV Export: Browser download completed');
				addCheckboxDebug('✅ CSV Export: Browser download completed');
				showSuccessNotification('CSV file downloaded successfully!');
			}
      } catch (error) {
			console.error('❌ CSV Export: Error occurred:', error);
			addCheckboxDebug(`❌ CSV Export: Error occurred: ${error.message}`);
			showSuccessNotification('Error exporting CSV: ' + error.message);
		}
	}

	// Weight editing functions
	function startEditingWeight(assessmentId: string) {
		editingWeight = { ...editingWeight, [assessmentId]: true };
		tempWeightValue = assessments.find(a => a.id === assessmentId)?.weight?.toString() || '';
		
		// Focus the input field after the DOM updates
		setTimeout(() => {
			const input = document.querySelector(`input[data-assessment-id="${assessmentId}"]`) as HTMLInputElement;
			if (input) {
				input.focus();
				input.select();
			}
		}, 100);
	}

	function cancelEditingWeight(assessmentId: string) {
		editingWeight = { ...editingWeight, [assessmentId]: false };
		tempWeightValue = '';
	}

	function saveWeight(assessmentId: string) {
		const weight = tempWeightValue.trim() ? parseFloat(tempWeightValue) : undefined;
		
		// Update the assessment weight
		const assessment = assessments.find(a => a.id === assessmentId);
		if (assessment) {
			assessment.weight = weight;
			onUpdateAssessments([...assessments]);
		}
		
		editingWeight = { ...editingWeight, [assessmentId]: false };
		tempWeightValue = '';
	}

	function handleWeightKeydown(event: KeyboardEvent, assessmentId: string) {
		if (event.key === 'Enter') {
			event.preventDefault();
			saveWeight(assessmentId);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			cancelEditingWeight(assessmentId);
		}
	}

	function removeAssessment(assessmentId: string) {
		const assessment = assessments.find(a => a.id === assessmentId);
		if (assessment) {
			assessmentToDelete = assessment;
			showDeleteConfirm = true;
		}
	}

	function confirmDelete() {
		if (assessmentToDelete) {
			const updatedAssessments = assessments.filter(a => a.id !== assessmentToDelete.id);
			assessments = updatedAssessments;
			onUpdateAssessments(updatedAssessments);
			showDeleteConfirm = false;
			assessmentToDelete = null;
		}
	}

	function cancelDelete() {
		showDeleteConfirm = false;
		assessmentToDelete = null;
	}

	function addAssessment() {
		if (localNewAssessmentName.trim()) {
			const newAssessment = {
				id: generateAssessmentId(),
				name: localNewAssessmentName.trim(),
				topics: [],
				categories: []
			};
			
			const updatedAssessments = [...assessments, newAssessment];
			assessments = updatedAssessments;
			onUpdateAssessments(updatedAssessments);
			
			// Reset form
			localNewAssessmentName = '';
			
			// Call parent add function if provided
			if (onAddAssessment) {
				onAddAssessment(newAssessment.name);
			}
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			addAssessment();
		}
	}

	// Duplicate assessment functions
	function startDuplicateAssessment(assessment: Assessment) {
		assessmentToDuplicate = assessment;
		duplicateAssessmentName = `${assessment.name} (Copy)`;
		showDuplicateDialog = true;
	}

	function cancelDuplicate() {
		showDuplicateDialog = false;
		assessmentToDuplicate = null;
		duplicateAssessmentName = '';
	}

	async function confirmDuplicate() {
		if (!assessmentToDuplicate || !duplicateAssessmentName.trim()) return;

		try {
			// Create a deep copy of the assessment with a new ID
			const newAssessment = {
				id: generateAssessmentId(),
				name: duplicateAssessmentName.trim(),
				topics: assessmentToDuplicate.topics ? JSON.parse(JSON.stringify(assessmentToDuplicate.topics)) : [],
				categories: assessmentToDuplicate.categories ? JSON.parse(JSON.stringify(assessmentToDuplicate.categories)) : [],
				weight: assessmentToDuplicate.weight,
				headerPhoto: assessmentToDuplicate.headerPhoto,
				knowledgeAreas: assessmentToDuplicate.knowledgeAreas ? JSON.parse(JSON.stringify(assessmentToDuplicate.knowledgeAreas)) : [],
				totalMarks: assessmentToDuplicate.totalMarks,
				markingMode: assessmentToDuplicate.markingMode,
				percentageRanges: assessmentToDuplicate.percentageRanges ? JSON.parse(JSON.stringify(assessmentToDuplicate.percentageRanges)) : []
			};

			// Copy assessment data (paragraphs, mappings, etc.) using existing storage keys
			if (subjectId) {
				const sourceKey = `${subjectId}-${assessmentToDuplicate.id}`;
				const targetKey = `${subjectId}-${newAssessment.id}`;
				let assessmentData: any = null;

				try {
					const stored = await invoke('read_subject_data', { subjectId: sourceKey });
					if (stored) {
						assessmentData = JSON.parse(String(stored));
					}
				} catch (error) {
					const legacyKey = `assessment-data-${sourceKey}`;
					const currentKey = `feedback-assessment-${sourceKey}`;
					const stored = localStorage.getItem(currentKey) || localStorage.getItem(legacyKey);
					if (stored) {
						assessmentData = JSON.parse(String(stored));
					}
				}

				if (assessmentData) {
					const updatedParagraphs = Array.isArray(assessmentData.paragraphs)
						? assessmentData.paragraphs.map((para: any, index: number) => {
								if (para && typeof para === 'object') {
									return { ...para, id: generateParagraphId(index) };
								}
								return para;
							})
						: assessmentData.paragraphs;

					const duplicatedData = {
						...assessmentData,
						paragraphs: updatedParagraphs || [],
						selectedParagraphs: []
					};

					try {
						await invoke('write_subject_data', {
							subjectId: targetKey,
							data: JSON.stringify(duplicatedData, null, 2)
						});
					} catch (error) {
						const fallbackKey = `feedback-assessment-${targetKey}`;
						localStorage.setItem(fallbackKey, JSON.stringify(duplicatedData, null, 2));
					}
				}
			}

			// Add the new assessment to the list
			const updatedAssessments = [...assessments, newAssessment];
			onUpdateAssessments(updatedAssessments);

			// Show success notification
			showSuccessNotification(`Assessment "${duplicateAssessmentName}" created successfully!`);

			// Close dialog
			showDuplicateDialog = false;
			assessmentToDuplicate = null;
			duplicateAssessmentName = '';
		} catch (error) {
			console.error('Error duplicating assessment:', error);
			showSuccessNotification('Error duplicating assessment. Please try again.');
		}
	}

	function handleDuplicateKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			confirmDuplicate();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			cancelDuplicate();
		}
	}

	// Helper function to get performance highlights (top, medium, lowest)
	function getPerformanceHighlights() {
		if (studentsWithMarks.length === 0) {
			return { topPerformer: null, mediumPerformer: null, lowestPerformer: null };
		}

		// Calculate final percentages for all students
		const studentPerformances = studentsWithMarks.map(student => {
			const summary = getFinalSummary(student.id);
			const percentage = summary && summary.percentage !== null ? summary.percentage : 0;
			const finalGrade = getFinalGrade(student.id);

			return {
				student,
				percentage,
				finalGrade,
				totalWeightedMarks: summary?.totalWeightedMarks ?? 0,
				totalWeight: summary?.totalWeight ?? 0
			};
		}).filter(perf => perf.finalGrade !== "N/A").sort((a, b) => b.percentage - a.percentage);

		if (studentPerformances.length === 0) {
			return { topPerformer: null, mediumPerformer: null, lowestPerformer: null };
		}

		const topPerformer = studentPerformances[0];
		const lowestPerformer = studentPerformances[studentPerformances.length - 1];
		const mediumIndex = Math.floor(studentPerformances.length / 2);
		const mediumPerformer = studentPerformances[mediumIndex];

		return { topPerformer, mediumPerformer, lowestPerformer };
	}

	// Helper function to get performance highlights for a specific assessment
	function getAssessmentPerformanceHighlights(assessmentId: string) {
		const assessment = assessments.find(a => a.id === assessmentId);
		if (!assessment) return { highestPerformers: [], mediumPerformers: [], needsSupport: [] };

		// Get all students with marks for this specific assessment
		const studentsWithAssessmentMarks = studentsWithMarks.filter(student => {
			const marks = getStudentMarks(student.id, assessmentId);
			return marks && marks.isComplete && marks.percentage !== null;
		});

		if (studentsWithAssessmentMarks.length === 0) {
			return { highestPerformers: [], mediumPerformers: [], needsSupport: [] };
		}

		// Calculate percentages for each student for this assessment
		const studentPerformances = studentsWithAssessmentMarks.map(student => {
			const marks = getStudentMarks(student.id, assessmentId);
			const maxMarks = getMaxPossibleRawMarks(assessmentId);
			const percentage = marks.percentage;
			const grade = getGradeInfo(percentage, assessment.percentageRanges || []).grade;

			return {
				student,
				marks: marks.total,
				percentage,
				grade,
				maxMarks
			};
		}).sort((a, b) => b.percentage - a.percentage);

		// Group students by performance levels - focusing on same marks
		const highestPerformers = [];
		const mediumPerformers = [];
		const needsSupport = [];

		if (studentPerformances.length === 0) {
			return { highestPerformers, mediumPerformers, needsSupport };
		}

		// Find the highest percentage achieved
		const highestPercentage = studentPerformances[0]?.percentage || 0;
		
		// Find the middle percentage (median)
		const middleIndex = Math.floor(studentPerformances.length / 2);
		const middlePercentage = studentPerformances[middleIndex]?.percentage || 0;
		
		// Find the lowest percentage achieved
		const lowestPercentage = studentPerformances[studentPerformances.length - 1]?.percentage || 0;
		
		// Group students by their performance levels
		studentPerformances.forEach(perf => {
			if (perf.percentage === highestPercentage) {
				// All students with the highest percentage
				highestPerformers.push(perf);
			} else if (perf.percentage === middlePercentage && perf.percentage !== highestPercentage) {
				// All students with the middle percentage (but not if it's the same as highest)
				mediumPerformers.push(perf);
			} else if (perf.percentage === lowestPercentage) {
				// All students with the lowest percentage (same lowest marks grouped together)
				needsSupport.push(perf);
			}
		});

		// If no medium performers found with exact middle percentage, find students around middle range
		if (mediumPerformers.length === 0 && studentPerformances.length > 2) {
			// Find students that are not highest or lowest performers
			const middleRangeStudents = studentPerformances.filter(perf => 
				perf.percentage !== highestPercentage && perf.percentage !== lowestPercentage
			);
			
			// Add middle range students to medium performers
			mediumPerformers.push(...middleRangeStudents);
		}

		return { highestPerformers, mediumPerformers, needsSupport };
	}

	// Helper function to get grade distribution
	function getGradeDistribution() {
		const gradeCounts = {};
		
		studentsWithMarks.forEach(student => {
			const grade = getFinalGrade(student.id);
			gradeCounts[grade] = (gradeCounts[grade] || 0) + 1;
		});

		return gradeBands.map(band => ({
			grade: band.grade,
			label: `${band.grade} (${band.rangeLabel})`,
			count: gradeCounts[band.grade] || 0,
			color: getGradeColor(band.grade)
		}));
	}

	// Student reordering functions
	// index is the row in the shown table; swap with the neighbouring shown student, skipping hidden ones.
	function swapShownStudents(index, otherIndex) {
		const a = resultStudents[index];
		const b = resultStudents[otherIndex];
		if (!a || !b) return;
		isReordering = true;
		const newStudentsWithMarks = [...studentsWithMarks];
		const i = newStudentsWithMarks.findIndex((s) => s.id === a.id);
		const j = newStudentsWithMarks.findIndex((s) => s.id === b.id);
		[newStudentsWithMarks[i], newStudentsWithMarks[j]] = [newStudentsWithMarks[j], newStudentsWithMarks[i]];
		studentsWithMarks = newStudentsWithMarks;
		// Reset reordering flag after a brief delay for visual feedback
		setTimeout(() => isReordering = false, 200);
	}

	function moveStudentUp(index) {
		swapShownStudents(index, index - 1);
	}

	function moveStudentDown(index) {
		swapShownStudents(index, index + 1);
	}

	// Show delete confirmation modal for student
	function deleteStudentFromSubject(studentId) {
		const student = students.find(s => s.id === studentId);
		if (!student) return;
		
		studentToDelete = student;
		showStudentDeleteConfirm = true;
	}

	// Confirm delete student from subject
	async function confirmStudentDelete() {
		if (!studentToDelete) return;

		try {
			// Delete evaluation data for each assessment in this subject
			for (const assessment of assessments) {
				try {
					// Try Tauri first
					await invoke('write_student_evaluation', {
						studentId: studentToDelete.id,
						assessmentId: assessment.id,
						data: JSON.stringify({
							studentId: studentToDelete.id,
							assessmentId: assessment.id,
							paragraphs: [],
							selectedParagraphs: [],
							studentName: '',
							studentImage: '',
							categoryMarks: {},
							manualTotalMarks: '',
							savedAt: new Date().toISOString()
						}, null, 2)
					});
				} catch (error) {
					// Fallback to localStorage
					const key = `student-evaluation-${studentToDelete.id}-${assessment.id}`;
					localStorage.removeItem(key);
				}
			}

			// Reload student evaluations to update the display
			await loadStudentEvaluations();
			
			// Close modal and show success notification
			const deletedName = studentToDelete?.name || 'Student';
			showStudentDeleteConfirm = false;
			studentToDelete = null;
			alert(`${deletedName} has been successfully removed from this subject.`);
    } catch (error) {
			console.error('Error deleting student from subject:', error);
			alert('Error removing student from subject. Please try again.');
		}
	}

	// Cancel student delete
	function cancelStudentDelete() {
		showStudentDeleteConfirm = false;
		studentToDelete = null;
	}
</script>

<style>
	.drag-row {
		transition: all 0.2s ease;
	}
	
	.drag-row:hover {
		background-color: rgba(0, 123, 255, 0.05);
	}
	
	.bi-grip-vertical:hover {
		color: #0d6efd !important;
	}
	
	.btn-sm.btn-outline-secondary:hover {
		background-color: #6c757d;
		border-color: #6c757d;
		color: white;
	}
	
	.btn-sm.btn-outline-secondary:disabled {
		opacity: 0.3;
		cursor: not-allowed;
	}
</style>

<div class="container-fluid assessment-manager">

	<!-- Add Assessment Form -->
	{#if showAddAssessment}
		<div class="row mb-4">
			<div class="col-12">
				<div class="card">
					<div class="card-header bg-light py-2">
						<h5 class="card-title mb-0">
							<i class="bi bi-plus-circle me-2"></i>Add New Assessment
						</h5>
    </div>
					<div class="card-body">
						<div class="row">
							<div class="col-12">
								<label for="assessmentName" class="form-label">Assessment Name:</label>
								<input
									id="assessmentName"
									type="text"
									class="form-control form-control-sm"
									placeholder="Enter assessment name..."
									bind:value={localNewAssessmentName}
									onkeydown={handleKeydown}
								>
							</div>
						</div>
						<div class="mt-3">
      <button 
								class="btn btn-success"
								onclick={addAssessment}
								disabled={!localNewAssessmentName.trim()}
							>
								<i class="bi bi-plus-circle me-1"></i>Add Assessment
      </button>
						</div>
					</div>
				</div>
			</div>
		</div>
	{/if}

	{#if assessments.length > 0}
		<div class="workspace-card-grid">
			{#each assessments as assessment (assessment.id)}
				<div class="border rounded p-3 shadow-sm d-flex flex-column assessment-card">
					<!-- Header Section -->
					<div class="d-flex justify-content-between align-items-center mb-3 flex-shrink-0">
							<div class="d-flex align-items-center">
								<i class="bi bi-clipboard-check text-primary me-2" style="font-size: 1.5rem;"></i>
								<h6 class="mb-0">Assessment</h6>
							</div>
							<div class="d-flex gap-1">
								<button
									class="btn btn-sm btn-outline-primary border-0"
									onclick={() => startDuplicateAssessment(assessment)}
									title="Duplicate assessment"
									aria-label="Duplicate assessment"
								>
									<i class="bi bi-copy"></i>
								</button>
								<button
									class="btn btn-sm btn-outline-danger border-0"
									onclick={() => removeAssessment(assessment.id)}
									title="Delete assessment"
									aria-label="Delete assessment"
								>
									<i class="bi bi-x"></i>
								</button>
							</div>
					</div>
					
					<!-- Content Section -->
					<div class="d-flex flex-column justify-content-center align-items-center flex-grow-1 text-center">
						<h5 class="mb-3 fw-normal">{assessment.name}</h5>
						<div class="d-flex gap-2 mb-4">
							<span class="badge bg-info">
								<i class="bi bi-book me-1"></i>
								{assessment.topics?.length || 0} topics
							</span>
							<span class="badge bg-success">
								<i class="bi bi-tags me-1"></i>
								{assessment.categories?.length || 0} categories
							</span>
    </div>
  </div>

					<!-- Action Section -->
					<div class="flex-shrink-0">
						<button 
							class="btn btn-success w-100"
							onclick={() => onSelectAssessment(assessment)}
						>
							<i class="bi bi-arrow-right me-2"></i>Open Feedback
						</button>
    </div>
				</div>
			{/each}
		</div>
		
		<!-- Students with Marks Table & Performance Overview -->
		{#if studentsWithMarks.length > 0}
			<div class="row mt-5">
				<div class="col-12">
					<div class="card">
						<div class="card-header d-flex flex-column flex-lg-row justify-content-between align-items-lg-center gap-3">
							<div>
								<h5 class="card-title mb-0">
									<i class="bi bi-people me-2"></i>Students with Marks
								</h5>
								{#if tableAssessmentNames}
									<small class="text-muted d-block mt-1">Showing: {tableAssessmentNames}</small>
								{/if}
								{#if excludedStudents.length > 0}
									<div class="d-flex flex-wrap align-items-center gap-1 mt-2 small">
										<span class="text-muted">Excluded:</span>
										{#each excludedStudents as student (student.id)}
											<button
												type="button"
												class="btn btn-sm btn-outline-secondary py-0 px-2"
												onclick={() => (excludedStudentIds = excludedStudentIds.filter((id) => id !== student.id))}
												title="Add back to results"
												aria-label={`Add ${student.name} back to results`}
											>
												{student.name} <i class="bi bi-arrow-counterclockwise ms-1"></i>
											</button>
										{/each}
										<button type="button" class="btn btn-link btn-sm p-0 ms-1" onclick={() => (excludedStudentIds = [])}>Restore all</button>
									</div>
								{/if}
							</div>
							<div class="d-flex flex-column flex-lg-row align-items-lg-center gap-2 w-100 w-lg-auto">
									<div class="dropdown flex-shrink-0" bind:this={columnDropdownContainer}>
										<button
											class="btn btn-outline-secondary btn-sm dropdown-toggle w-100 w-lg-auto"
											type="button"
											id="columnSelectorDropdown"
											aria-expanded={showColumnDropdown}
											aria-haspopup="true"
											title="Choose which columns go into the PDF and CSV"
											onclick={toggleColumnDropdown}
										>
											<i class="bi bi-printer me-1"></i>Print columns ({printedColumnCount}/{exportColumnOptions.length})
										</button>
										<div
											class="dropdown-menu dropdown-menu-end p-3 shadow"
											class:show={showColumnDropdown}
											aria-labelledby="columnSelectorDropdown"
											aria-hidden={!showColumnDropdown}
											style="min-width: 280px; max-height: 420px; overflow-y: auto; z-index: 1100;"
										>
											<p class="text-muted small mb-2">Ticked columns go into the PDF and CSV. Assessments hidden from the table are left out.</p>
											<div class="d-flex gap-2 mb-2">
												<button type="button" class="btn btn-link btn-sm p-0" onclick={() => setAllPrintColumns(true)}>All</button>
												<button type="button" class="btn btn-link btn-sm p-0" onclick={() => setAllPrintColumns(false)}>None</button>
											</div>
										{#each exportColumnGroups as group, groupIndex (group.title + groupIndex)}
											<h6 class="dropdown-header px-0 pb-1 pt-2 fw-semibold text-body">{group.title}</h6>
											{#each group.options as column (column.id)}
												<div class="form-check mb-1">
													<input
														class="form-check-input"
														type="checkbox"
														id={`column-print-${column.id}`}
														checked={!isColumnHidden(hiddenColumnsSet, column.label, column.aliases)}
														onchange={(event) => handleColumnCheckboxChange(column.label, !(event.target as HTMLInputElement).checked)}
													>
													<label class="form-check-label small" for={`column-print-${column.id}`}>{column.text}</label>
												</div>
											{/each}
										{/each}
									</div>
								</div>
								<div class="dropdown flex-shrink-0" bind:this={assessmentDropdownContainer}>
									<button
										class="btn btn-outline-primary btn-sm dropdown-toggle w-100 w-lg-auto"
										type="button"
										id="tableAssessmentDropdown"
										aria-expanded={showAssessmentDropdown}
										aria-haspopup="true"
										title="Choose which assessments show in this table"
										onclick={(event) => { event.stopPropagation(); showAssessmentDropdown = !showAssessmentDropdown; }}
									>
										<i class="bi bi-clipboard-check me-1"></i>Assessments ({tableAssessments.length}/{assessments.length})
									</button>
									<div
										class="dropdown-menu dropdown-menu-end p-3 shadow"
										class:show={showAssessmentDropdown}
										aria-labelledby="tableAssessmentDropdown"
										aria-hidden={!showAssessmentDropdown}
										style="min-width: 260px; max-height: 320px; overflow-y: auto; z-index: 1100;"
									>
										<p class="text-muted small mb-2">Check the assessments to show in the table.</p>
										<div class="d-flex gap-2 mb-2">
											<button type="button" class="btn btn-link btn-sm p-0" onclick={() => (hiddenTableAssessmentIds = [])}>All</button>
											<button type="button" class="btn btn-link btn-sm p-0" onclick={() => (hiddenTableAssessmentIds = assessments.map((a) => a.id))}>None</button>
										</div>
										{#each assessments as assessment (assessment.id)}
											<div class="form-check mb-2">
												<input
													class="form-check-input"
													type="checkbox"
													id={`table-assessment-${assessment.id}`}
													checked={!hiddenTableAssessmentIds.includes(assessment.id)}
													onchange={(event) => toggleTableAssessment(assessment.id, (event.target as HTMLInputElement).checked)}
												>
												<label class="form-check-label small" for={`table-assessment-${assessment.id}`}>{assessment.name}</label>
											</div>
										{/each}
									</div>
								</div>
								<div class="btn-group" role="group">
									<!-- Test button - always enabled -->
									<button 
										class="btn btn-outline-danger btn-sm"
										onclick={handlePrintToDownload}
										title="Generate and download PDF marks report"
									>
										<i class="bi bi-file-earmark-pdf me-1"></i>Download PDF
									</button>
									<button 
										class="btn btn-outline-success btn-sm"
										onclick={exportToCSV}
										disabled={studentsWithMarks.length === 0}
										title="Export marks to CSV for Excel"
									>
										<i class="bi bi-download me-1"></i>Export CSV
									</button>
								</div>
							</div>
						</div>
						<div class="card-body p-0">
							<div class="table-responsive">
								<table class="table table-hover mb-0">
									<thead class="table-light">
										<tr>
											<th scope="col" class="sticky-top">
												<i class="bi bi-person me-2"></i>Student
											</th>
								{#each tableAssessments as assessment (assessment.id)}
												<th scope="col" class="text-center sticky-top" colspan="2">
													<div class="d-flex flex-column align-items-center">
														<i class="bi bi-clipboard-check me-1"></i>
														<span>{assessment.name}</span>
													</div>
												</th>
											{/each}
											<th scope="col" class="text-center sticky-top">
												<i class="bi bi-calculator me-1"></i>Total
											</th>
											<th scope="col" class="text-center sticky-top">
												<i class="bi bi-award me-1"></i>Final Grade
											</th>
										</tr>
										<tr>
											<th scope="col" class="sticky-top">
												<!-- Empty for student column -->
											</th>
{#each tableAssessments as assessment (assessment.id)}
												<th scope="col" class="text-center sticky-top">
													<small class="text-muted">Marks</small>
												</th>
												<th scope="col" class="text-center sticky-top">
													{#if editingWeight[assessment.id]}
														<div class="d-flex align-items-center justify-content-center gap-1">
															<input
																type="number"
																class="form-control form-control-sm"
																style="width: 60px;"
																bind:value={tempWeightValue}
																onkeydown={(e) => handleWeightKeydown(e, assessment.id)}
																oninput={(e) => {
																	tempWeightValue = (e.target as HTMLInputElement).value;
																}}
																placeholder="0"
																min="0"
																max="100"
																step="0.1"
																aria-label="Weight percentage"
																data-assessment-id={assessment.id}
															>
          <button 
																class="btn btn-sm btn-success p-1"
																onclick={() => saveWeight(assessment.id)}
																title="Save"
																aria-label="Save weight"
																style="font-size: 0.7rem;"
															>
																<i class="bi bi-check"></i>
															</button>
															<button 
																class="btn btn-sm btn-secondary p-1"
																onclick={() => cancelEditingWeight(assessment.id)}
																title="Cancel"
																aria-label="Cancel editing"
																style="font-size: 0.7rem;"
															>
																<i class="bi bi-x"></i>
          </button>
        </div>
													{:else}
														<div class="d-flex align-items-center justify-content-center gap-1">
															<small class="text-muted">{assessment.weight || 0}%</small>
															{#if getAssessmentSetupIssue(assessment)}
																<i
																	class="bi bi-exclamation-triangle-fill text-warning"
																	title={`% cannot be worked out: ${getAssessmentSetupIssue(assessment)} Fix it in the assessment settings.`}
																	aria-label={`Setup problem: ${getAssessmentSetupIssue(assessment)}`}
																	role="img"
																></i>
															{/if}
															<i
																class="bi bi-pencil text-muted"
																onclick={() => startEditingWeight(assessment.id)}
																onkeydown={(e) => e.key === 'Enter' && startEditingWeight(assessment.id)}
																style="cursor: pointer; font-size: 0.8rem;"
																title="Edit weight percentage"
																role="button"
																tabindex="0"
															></i>
      </div>
													{/if}
												</th>
											{/each}
											<th scope="col" class="text-center sticky-top">
												<small class="text-muted">Total</small>
											</th>
											<th scope="col" class="text-center sticky-top">
												<small class="text-muted">Grade</small>
											</th>
										</tr>
									</thead>
									<tbody>
								{#each resultStudents as student, index (student.id)}
									{@const finalSummary = getFinalSummary(student.id)}
									{@const finalGrade = getFinalGrade(student.id)}
											<tr class="drag-row" 
												style="cursor: move;">
												<td class="align-middle sticky-start bg-white" style="min-width: 200px;">
													<div class="d-flex align-items-center">
														<div class="me-3" style="width: 20px; font-weight: 600;">
															{index + 1}.
    </div>
														<div class="flex-grow-1">
															<div class="d-flex align-items-center justify-content-between">
																<div class="d-flex align-items-center">
																	<span>{student.name}</span>
  </div>
																<div class="d-flex gap-1">
																	<button 
																		class="btn btn-sm btn-outline-secondary ui-icon-action"
																		onclick={() => moveStudentUp(index)}
																		disabled={index === 0}
																		title="Move up"
																		aria-label="Move student up">
																		<i class="bi bi-chevron-up"></i>
																	</button>
																	<button 
																		class="btn btn-sm btn-outline-secondary ui-icon-action"
																		onclick={() => moveStudentDown(index)}
																		disabled={index === resultStudents.length - 1}
																		title="Move down"
																		aria-label="Move student down">
																		<i class="bi bi-chevron-down"></i>
																	</button>
																	<button
																		class="btn btn-sm btn-outline-warning ui-icon-action"
																		onclick={() => (excludedStudentIds = [...excludedStudentIds, student.id])}
																		title="Exclude from results (marks are kept)"
																		aria-label={`Exclude ${student.name} from results`}>
																		<i class="bi bi-person-dash"></i>
																	</button>
																</div>
															</div>
															<small class="text-muted">{student.studentId}</small>
														</div>
													</div>
												</td>
								{#each tableAssessments as assessment (assessment.id)}
									{@const marks = getStudentMarks(student.id, assessment.id)}
									{@const weighted = getWeightedMarks(student.id, assessment.id)}
									{@const maxRawMarks = getMaxPossibleRawMarks(assessment.id)}
									{@const barPercentage = marks?.percentage ?? 0}
									<!-- Marks Column -->
									<td class="align-middle text-center">
										{#if marks}
											{#if marks.hasMarks}
												<span class="badge bg-success fs-6">
													{marks.total}
												</span>
											{:else}
												<span class="text-muted small">No marks</span>
											{/if}
										{:else}
											<span class="text-muted small">No marks</span>
										{/if}
									</td>
													<!-- Weight Percentage Column (showing proportional bar and weighted value) -->
													<td class="align-middle text-center">
														<div class="d-flex flex-column align-items-center gap-2">
															<!-- Proportional Bar (representing calculated marks) -->
										<div class="w-100" style="max-width: 80px;">
											{#if weighted}
																	
																	<div class="progress" style="height: 8px; background-color: #e9ecef;">
																		<div 
																			class="progress-bar" 
																			role="progressbar" 
																			style="width: {Math.min(Math.max(barPercentage, 0), 100)}%; background-color: {getDynamicColor(marks.total, maxRawMarks)};"
																			aria-valuenow={marks.total} 
																			aria-valuemin="0" 
																			aria-valuemax={maxRawMarks}
																		></div>
      </div>
																	<small class="text-muted">{weighted.displayValue}</small>
																{:else}
																	<div class="progress" style="height: 8px;">
																		<div class="progress-bar bg-secondary" style="width: 0%"></div>
																	</div>
																	<small class="text-muted" title={getNotCalculatedReason(assessment, marks)} style="cursor: help;">N/A</small>
																{/if}
															</div>
														</div>
													</td>
    {/each}
												<!-- Total Column -->
												<td class="align-middle text-center">
													{#if finalSummary.isComplete && finalSummary.percentage !== null}
														<span class="badge bg-success-subtle text-success fw-semibold">
															{finalSummary.percentage.toFixed(1)}
														</span>
													{:else}
														<span class="text-muted" title="Needs a calculated % in every ticked assessment that has a weight." style="cursor: help;">N/A</span>
													{/if}
												</td>
									<!-- Grades Column -->
									<td class="align-middle text-center">
										{#if finalGrade !== "N/A"}
											{@const gradeColor = getGradeColor(finalGrade)}
														<span class="badge {gradeColor} fs-6">
															{finalGrade}
														</span>
													{:else}
														<span class="text-muted">N/A</span>
													{/if}
												</td>
											</tr>
										{/each}
									</tbody>
								</table>
						</div>
					</div>
				</div>
			</div>
			</div>

			<!-- Performance Highlights Cards for Each Assessment -->
			<div class="performance-highlights-grid mt-4">
				{#each assessments as assessment (assessment.id)}
					{@const highlights = getAssessmentPerformanceHighlights(assessment.id)}
					{#if highlights.highestPerformers.length > 0 || highlights.mediumPerformers.length > 0 || highlights.needsSupport.length > 0}
						<div class="performance-highlight-card">
							<div class="card h-100 shadow-sm w-100">
								<!-- Card Header -->
								<div class="card-header bg-primary text-white">
									<div class="d-flex align-items-center">
										<i class="bi bi-trophy me-2" style="font-size: 1.2rem;"></i>
										<h6 class="mb-0 fw-bold">Performance Highlights</h6>
									</div>
									<small class="opacity-75">{assessment.name}</small>
								</div>
								
								<!-- Card Body -->
								<div class="card-body p-3">
									<!-- Highest Performers -->
									{#if highlights.highestPerformers.length > 0}
										<div class="mb-3">
											<div class="d-flex align-items-center mb-2">
												<div class="bg-success rounded-circle p-1 me-2">
													<i class="bi bi-trophy text-white" style="font-size: 0.8rem;"></i>
												</div>
												<span class="fw-bold text-success small">Highest Performer{highlights.highestPerformers.length > 1 ? 's' : ''}</span>
											</div>
                                            {#each highlights.highestPerformers as performer (performer.student.id)}
												<div class="d-flex justify-content-between align-items-center mb-1">
													<span class="small">{performer.student.name}</span>
													<span class="badge bg-success text-white fw-bold">
														{performer.grade} ({performer.percentage.toFixed(1)}%)
													</span>
												</div>
											{/each}
										</div>
									{/if}
									
									<!-- Medium Performers -->
									{#if highlights.mediumPerformers.length > 0}
										<div class="mb-3">
											<div class="d-flex align-items-center mb-2">
												<div class="bg-warning rounded-circle p-1 me-2">
													<i class="bi bi-award text-dark" style="font-size: 0.8rem;"></i>
												</div>
												<span class="fw-bold text-warning small">Medium Performer{highlights.mediumPerformers.length > 1 ? 's' : ''}</span>
											</div>
                                            {#each highlights.mediumPerformers as performer (performer.student.id)}
												<div class="d-flex justify-content-between align-items-center mb-1">
													<span class="small">{performer.student.name}</span>
													<span class="badge bg-warning text-dark fw-bold">
														{performer.grade} ({performer.percentage.toFixed(1)}%)
													</span>
												</div>
											{/each}
										</div>
									{/if}
									
									<!-- Needs Support -->
									{#if highlights.needsSupport.length > 0}
										<div class="mb-2">
											<div class="d-flex align-items-center mb-2">
												<div class="bg-danger rounded-circle p-1 me-2">
													<i class="bi bi-exclamation-triangle text-white" style="font-size: 0.8rem;"></i>
												</div>
												<span class="fw-bold text-danger small">Needs Support</span>
											</div>
                                            {#each highlights.needsSupport as performer (performer.student.id)}
												<div class="d-flex justify-content-between align-items-center mb-1">
													<span class="small">{performer.student.name}</span>
													<span class="badge bg-danger text-white fw-bold">
														{performer.grade} ({performer.percentage.toFixed(1)}%)
													</span>
												</div>
											{/each}
										</div>
									{/if}
								</div>
							</div>
						</div>
					{/if}
				{/each}
			</div>
			
			<!-- Grade Distribution Table -->
			<div class="row mt-4">
				<div class="col-12">
					<div class="card shadow-sm">
						<div class="card-header bg-info text-white">
							<div class="d-flex align-items-center">
								<i class="bi bi-bar-chart me-2" style="font-size: 1.2rem;"></i>
								<h6 class="mb-0 fw-bold">Grade Distribution</h6>
							</div>
							<small class="opacity-75">Overall performance breakdown</small>
						</div>
						<div class="card-body p-0">
							<div class="table-responsive">
								<table class="table table-hover mb-0">
									<thead class="table-light">
										<tr>
											<th scope="col" class="fw-bold">
												<i class="bi bi-award me-2"></i>Grade
											</th>
											<th scope="col" class="text-center fw-bold">
												<i class="bi bi-people me-2"></i>Count
											</th>
											<th scope="col" class="text-center fw-bold">
												<i class="bi bi-percent me-2"></i>Percentage
											</th>
											<th scope="col" class="text-center fw-bold">
												<i class="bi bi-graph-up me-2"></i>Range
											</th>
										</tr>
									</thead>
									<tbody>
                                        {#each getGradeDistribution() as gradeData (gradeData.grade)}
											<tr>
												<td class="align-middle">
													<span class="badge {gradeData.color} fs-6 fw-bold">
														{gradeData.grade}
													</span>
												</td>
												<td class="align-middle text-center">
													<span class="fw-bold">{gradeData.count}</span>
												</td>
												<td class="align-middle text-center">
													<span class="fw-bold">
														{studentsWithMarks.length > 0 ? ((gradeData.count / studentsWithMarks.length) * 100).toFixed(1) : '0.0'}%
													</span>
												</td>
												<td class="align-middle text-center">
													<small class="text-muted">
														{gradeData.label.split('(')[1]?.replace(')', '') || 'N/A'}
													</small>
												</td>
											</tr>
										{:else}
											<tr>
												<td colspan="4" class="text-center text-muted py-4">
													<i class="bi bi-info-circle me-2"></i>
													No grades available yet
												</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						</div>
					</div>
				</div>
			</div>
		{:else}
			<div class="row mt-5">
				<div class="col-12">
					<div class="card border-0 shadow-sm">
						<div class="card-body text-center py-4">
							<i class="bi bi-clipboard-x text-muted mb-3" style="font-size: 3rem;"></i>
							<h5 class="text-muted mb-2">No Students with Marks</h5>
							<p class="text-muted mb-0">Add marks to students to see the marksheet, performance cards, and grading chart.</p>
						</div>
					</div>
				</div>
			</div>
		{/if}
	{:else}
		<div class="row">
			<div class="col-12">
				<div class="text-center py-5">
					<div class="card border-0 shadow-sm">
						<div class="card-body py-5">
							<i class="bi bi-clipboard-check text-muted mb-3" style="font-size: 4rem;"></i>
							<h4 class="text-muted mb-3">No assessments created yet</h4>
							<p class="text-muted mb-4 fs-6">Create your first assessment to start organizing feedback and categories.</p>
						</div>
					</div>
				</div>
			</div>
		</div>
	{/if}
</div>

<!-- Custom Delete Confirmation Dialog -->
{#if showDeleteConfirm && assessmentToDelete}
	<div class="modal show d-block" style="background-color: rgba(0,0,0,0.5);" tabindex="-1">
		<div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
				<div class="modal-header bg-danger text-white">
					<h5 class="modal-title">
						<i class="bi bi-exclamation-triangle me-2"></i>Confirm Deletion
					</h5>
          </div>
          <div class="modal-body">
					<div class="d-flex align-items-center mb-3">
						<i class="bi bi-clipboard-check text-danger me-3" style="font-size: 2rem;"></i>
						<div>
							<h6 class="mb-1">Assessment: <strong>{assessmentToDelete.name}</strong></h6>
							<p class="text-muted mb-0">{assessmentToDelete.categories?.length || 0} categories</p>
						</div>
					</div>
					<div class="alert alert-warning">
						<i class="bi bi-warning me-2"></i>
						<strong>Warning:</strong> This will permanently delete the assessment and all its data. This action cannot be undone.
					</div>
					<p class="mb-0">Are you sure you want to delete this assessment?</p>
          </div>
          <div class="modal-footer">
					<button type="button" class="btn btn-secondary" onclick={cancelDelete}>
						<i class="bi bi-x-circle me-2"></i>Cancel
					</button>
					<button type="button" class="btn btn-danger" onclick={confirmDelete}>
						<i class="bi bi-trash me-2"></i>Delete Assessment
					</button>
          </div>
        </div>
      </div>
    </div>
  {/if}

<!-- Student Delete Confirmation Dialog -->
{#if showStudentDeleteConfirm && studentToDelete}
	<div class="modal show d-block" style="background-color: rgba(0,0,0,0.5);" tabindex="-1">
		<div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
				<div class="modal-header bg-danger text-white">
					<h5 class="modal-title">
						<i class="bi bi-exclamation-triangle me-2"></i>Remove Student from Subject
					</h5>
          </div>
          <div class="modal-body">
					<div class="d-flex align-items-center mb-3">
						<i class="bi bi-person-x text-danger me-3" style="font-size: 2rem;"></i>
						<div>
							<h6 class="mb-1">Student: <strong>{studentToDelete.name}</strong></h6>
							<p class="text-muted mb-0">ID: {studentToDelete.studentId}</p>
						</div>
					</div>
					<div class="alert alert-warning">
						<i class="bi bi-warning me-2"></i>
						<strong>Warning:</strong> This will remove the student from this subject and delete all their evaluation data (marks, selections, feedback) for all assessments in this subject. This action cannot be undone.
					</div>
					<div class="alert alert-info">
						<i class="bi bi-info-circle me-2"></i>
						<strong>Note:</strong> The student will remain in the global student list and can be added to other subjects.
					</div>
					<p class="mb-0">Are you sure you want to remove this student from this subject?</p>
          </div>
          <div class="modal-footer">
					<button type="button" class="btn btn-secondary" onclick={cancelStudentDelete}>
						<i class="bi bi-x-circle me-2"></i>Cancel
					</button>
					<button type="button" class="btn btn-danger" onclick={confirmStudentDelete}>
						<i class="bi bi-person-x me-2"></i>Remove Student
					</button>
          </div>
        </div>
      </div>
    </div>
  {/if}

<!-- Success Notification Toast -->
  {#if showNotification}
	<div class="toast-container position-fixed top-0 end-0 p-3" style="z-index: 9999;">
		<div class="toast show" role="alert" aria-live="assertive" aria-atomic="true">
			<div class="toast-header bg-success text-white">
				<i class="bi bi-check-circle me-2"></i>
				<strong class="me-auto">Success</strong>
				<button type="button" class="btn-close btn-close-white" aria-label="Close notification" onclick={() => showNotification = false}></button>
      </div>
      <div class="toast-body">
        {notificationMessage}
      </div>
    </div>
</div>
{/if}

<!-- CSV Export Confirmation Modal -->
{#if showCSVExportModal}
<div class="modal show d-block" tabindex="-1" style="background-color: rgba(0,0,0,0.5);">
  <div class="modal-dialog modal-dialog-centered">
    <div class="modal-content">
      <div class="modal-header bg-success text-white">
        <h5 class="modal-title">
          <i class="bi bi-download me-2"></i>Export CSV Confirmation
        </h5>
        <button type="button" class="btn-close btn-close-white" aria-label="Close" onclick={cancelCSVExport}></button>
      </div>
      <div class="modal-body">
        <div class="row">
          <div class="col-12">
            <p class="mb-3">Are you sure you want to export marks to CSV?</p>

            <div class="alert alert-info mb-3">
              <div class="row">
                <div class="col-6">
                  <strong>Students:</strong> {studentsWithMarks.length}
                </div>
                <div class="col-6">
                  <strong>Assessments:</strong> {assessments.length}
                </div>
              </div>
              <div class="row mt-2">
                <div class="col-12">
                  <strong>Subject:</strong> {subjectName}
                </div>
              </div>
            </div>

            <p class="text-muted small mb-0">
              <i class="bi bi-info-circle me-1"></i>
              This will save a CSV file to your Downloads folder for analysis in Excel or other spreadsheet applications.
            </p>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" onclick={cancelCSVExport}>
          <i class="bi bi-x-circle me-1"></i>Cancel
        </button>
        <button type="button" class="btn btn-success" onclick={confirmCSVExport}>
          <i class="bi bi-download me-1"></i>Export CSV
        </button>
      </div>
    </div>
  </div>
</div>
{/if}

<!-- Duplicate Assessment Dialog -->
{#if showDuplicateDialog && assessmentToDuplicate}
<div class="modal show d-block" tabindex="-1" style="background-color: rgba(0,0,0,0.5);">
  <div class="modal-dialog modal-dialog-centered">
    <div class="modal-content">
      <div class="modal-header bg-primary text-white">
        <h5 class="modal-title">
          <i class="bi bi-copy me-2"></i>Duplicate Assessment
        </h5>
        <button type="button" class="btn-close btn-close-white" aria-label="Close" onclick={cancelDuplicate}></button>
      </div>
      <div class="modal-body">
        <div class="mb-3">
          <div class="d-flex align-items-center mb-3">
            <i class="bi bi-clipboard-check text-primary me-3" style="font-size: 2rem;"></i>
            <div>
              <h6 class="mb-1">Duplicating: <strong>{assessmentToDuplicate.name}</strong></h6>
              <p class="text-muted mb-0 small">
                {assessmentToDuplicate.categories?.length || 0} categories,
                {assessmentToDuplicate.topics?.length || 0} topics
              </p>
            </div>
          </div>

          <div class="alert alert-info">
            <i class="bi bi-info-circle me-2"></i>
            This will create a complete copy of the assessment including all categories, knowledge areas, marking mode, and paragraphs.
          </div>

          <label for="duplicateAssessmentName" class="form-label fw-bold">New Assessment Name:</label>
          <input
            id="duplicateAssessmentName"
						type="text"
						class="form-control"
						placeholder="Enter new assessment name..."
						bind:value={duplicateAssessmentName}
						onkeydown={handleDuplicateKeydown}
					/>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" onclick={cancelDuplicate}>
          <i class="bi bi-x-circle me-1"></i>Cancel
        </button>
        <button
          type="button"
          class="btn btn-primary"
          onclick={confirmDuplicate}
          disabled={!duplicateAssessmentName.trim()}
        >
          <i class="bi bi-copy me-1"></i>Duplicate Assessment
        </button>
      </div>
    </div>
  </div>
</div>
{/if}
