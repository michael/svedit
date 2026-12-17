import type { Document, DocumentNode } from 'svedit';
import { playground_doc } from '../playground_doc.js';

/**
 * The playground in Arabic, right to left. The same nodes as the English
 * document, with every text replaced by id, so both pages strain the gap
 * model with the same blocks. The wrapping rows swap their direction: here
 * they run right to left by default, and the one that runs right to left in
 * English runs left to right.
 *
 * A Latin run that starts or ends with punctuation (a URL flag, a path, a
 * pseudo-element) gets a left-to-right mark (U+200E) on each side, so the
 * punctuation stays with the run.
 */
const lrm = '‎';

/** Texts by node id: a string sets `content`, an object sets each property. */
const texts: Record<string, string | Record<string, string>> = {
	h_intro: 'ملعب هندسة الإدراج',
	p_intro: `كل كتلة أدناه تختبر نموذج فجوات العُقد بطريقة مختلفة. انتقل إلى وضع التحرير، وانقر بين العناصر، واضغط Enter. الخطة وراء هذه الصفحة في docs/insertion-geometry.md. أضف ${lrm}?nocull${lrm} إلى الرابط لتحديد موضع كل فجوة في الصفحة دفعة واحدة (بطيء، للقياس).`,

	h_tabs: '1. علامات التبويب: عقدة مقسومة',
	p_tabs:
		'رأس علامة التبويب يحمل نقطة الارتساء، لذا تقع الفجوات بين الرؤوس. ضيّق النافذة إلى أقل من 48rem فتتكدّس علامات التبويب: تعود نقطة الارتساء إلى علامة التبويب كاملة عبر استعلام وسائط.',
	tab_a_p1: 'اللوحة الأولى. رأس علامة تبويبها في الشريط أعلاه.',
	tab_a_p2: 'فقرة ثانية، كي تكون للوحة فجوة خاصة بها للنقر عليها.',
	tab_b_p1: 'اللوحة الثانية.',
	tab_c_p1: 'اللوحة الثالثة.',
	tab_a: { label: 'نظرة عامة' },
	tab_b: { label: 'التفاصيل' },
	tab_c: { label: 'السجل' },

	h_deck: '2. مجموعة بطاقات: عناصر متراكبة في صف',
	p_deck:
		'تتراكب البطاقات بمقدار الثلث. تقع الفجوة بين بطاقتين على الحدّ الظاهر، الحافة اليمنى للبطاقة العليا. المجموعة الثانية تُدير بطاقاتها: تموضع الارتساء يقرأ الصناديق قبل التحويل، فلاحظ انجراف العلامات.',
	card_1: { title: 'الآس' },
	card_2: { title: 'اثنان' },
	card_3: { title: 'ثلاثة' },
	card_4: { title: 'أربعة' },
	card_5: { title: 'الآس' },
	card_6: { title: 'اثنان' },
	card_7: { title: 'ثلاثة' },
	card_8: { title: 'أربعة' },

	h_stack: '2ب. كومة: عناصر متراكبة في عمود',
	p_stack: 'التراكب نفسه في تدفق عمودي. تقع الفجوة على الحافة العليا للبطاقة الأمامية.',
	card_9: { title: 'الأسفل' },
	card_10: { title: 'الوسط' },
	card_11: { title: 'الأعلى' },

	h_carousel: '3. دوّارة: عنصر واحد ظاهر في كل مرة',
	p_carousel: `دوّارة بـCSS خالص: صف بالتقاط تمرير مع نقاط ${lrm}::scroll-marker${lrm} وأسهم ${lrm}::scroll-button${lrm}، ولا شيء حول الشرائح سوى عناصر زائفة. تحتفظ كل شريحة بصندوقها، فتقع الفجوات على الحدود وتتمرّر معها؛ وتطلّ الشرائح المجاورة، فيظهر حدّ الشريحة المعروضة على الشاشة. وضع المؤشر في شريحة يمرّرها إلى مجال الرؤية.`,
	slide_1: {
		title: 'الشريحة الأولى',
		body: 'مرّر جانبيًا، أو استخدم الأسهم والنقاط التي يرسمها المتصفح.'
	},
	slide_2: {
		title: 'الشريحة الثانية',
		body: 'انقر الحدّ عند حافة المسرح واضغط Enter لإضافة شريحة هناك.'
	},
	slide_3: {
		title: 'الشريحة الثالثة',
		body: 'الشريحة المخفية بـ display: none لا صندوق لها ولا فجوة؛ أما الشريحة المُمرَّرة بعيدًا فتحتفظ بكليهما.'
	},

	h_accordion: '3ب. أكورديون: مصفوفات متداخلة مخفية',
	acc_a_p1: 'الإجابة مصفوفة عُقد. عند الطيّ لا تكون لفجواتها نقاط ارتساء فتبقى مخفية.',
	acc_a_p2: 'وعند الفتح تعمل كأي كومة.',
	acc_b_p1: 'الإجابة الثانية.',
	acc_a: { question: 'ما المخفي هنا؟' },
	acc_b: { question: 'وهنا؟' },

	h_outline: '3ج. مخطط: خمسة مستويات عمقًا',
	p_outline: `محرّر مخططات: لكل سطر نقطة، ويتدلّى المخطط المتداخل تحت السطر الذي قبله، بمسافة بادئة واحدة وخط إرشادي. يُظهر كل مستوى الفجوات بين أسطره؛ ويدلّ عرض الفجوة على المستوى الذي تُدرج فيه. يُدخل Tab السطر مستوى واحدًا، ويُخرجه Shift+Tab مستوى واحدًا. اضغط Escape للصعود مستوى. التداخل المتلاصق دون أي تنسيق موجود في ${lrm}/lab/nesting${lrm}.`,
	ol_5_p1: 'المستوى 5، السطر الأعمق.',
	ol_4_p1: 'المستوى 4، قبل المستوى الأعمق.',
	ol_4_p2: 'المستوى 4، بعده.',
	ol_3_p1: 'المستوى 3.',
	ol_2_p1: 'المستوى 2.',
	ol_1_p1: 'المستوى 1، يبدأ المخطط هنا.',
	ol_1_p2: 'المستوى 1، وينتهي هنا.',

	h_pinboard: '4. لوحة دبابيس: موضع بالإحداثيات',
	p_pinboard:
		'تقع الدبابيس في خلايا. انقر خلية فارغة لإضافة دبوس فيها، واسحب الدبوس من مقبضه لنقله. فجوات العُقد معطّلة: الترتيب هنا مجرد حفظ سجلات، والمعنى في الموضع.',
	pin_1: 'أعلى اليمين',
	pin_2: 'الوسط يسارًا',
	pin_3: 'الأسفل',

	h_canvas: '4ب. لوحة رسم: موضع حرّ',
	p_canvas:
		'تقع الملاحظات عند إحداثيات بالبكسل، تُقاس من اليسار في الاتجاهين. انقر مساحة فارغة لإضافة ملاحظة هناك، وانقر ملاحظة لتحديدها، واسحبها من شريطها العلوي. كل ملاحظة موضوعة موضعًا مطلقًا داخل عقدتها ذات الارتفاع الصفري، وتُنقل نقطة الارتساء إلى الصندوق الموضوع.',
	note_1: 'حرّكني',
	note_2: 'انقر مساحة فارغة\nلإضافة ملاحظة',
	note_3: 'Esc يحدّد الملاحظة',

	h_table: '4ج. جدول: صفوف من الخلايا',
	p_table:
		'الصفوف مصفوفة بتدفق عمودي، والخلايا مصفوفة بتدفق أفقي داخل كل صف. يُرسم كل حدّ عمود مرة واحدة على امتداد الجدول كله، وكذلك مؤشر العمود، فيُقرأ الحدّ نقطة إدراج واحدة؛ والفجوة بين خليتين تُدرج عمودًا كاملًا، إذ يكرّر المُدرِج الخلية في كل صف. والفجوة بين الصفوف تُدرج صفًا بالعدد الصحيح من الخلايا. حذف خلية محدّدة يحذف تلك الخلية وحدها.',
	cell_0_0: 'الاسم',
	cell_0_1: 'النوع',
	cell_0_2: 'الارتساء',
	cell_1_0: 'علامات التبويب',
	cell_1_1: 'عقدة مقسومة',
	cell_1_2: 'الرأس',
	cell_2_0: 'مجموعة بطاقات',
	cell_2_1: 'تراكب',
	cell_2_2: 'البطاقة',
	cell_3_0: 'لوحة رسم',
	cell_3_1: 'إحداثيات',
	cell_3_2: 'صندوق موضوع',

	h_timeline: '5. خط زمني: تسلسل مدمج',
	p_timeline:
		'يمرّ عمود فقري عبر الأحداث. تقع نقطة الارتساء على عمود النص، فتبقى الفجوات والمؤشرات يسار العمود الفقري. غلاف موضوع حول المصفوفة يحمل العمود الفقري وهو الكتلة الحاوية لعناصر الفجوات؛ وحشوته تمنح فجوات الحواف مساحتها.',
	ev_1: 'الإصدار الأول.',
	ev_2: 'فجوات العُقد تحصل على تموضع الارتساء.',
	ev_3: 'هندسة الإدراج.',

	h_grid: 'مرجع: شبكة ملتفّة',
	cell_1: 'خلية 1',
	cell_2: 'خلية 2',
	cell_3: 'خلية 3',
	cell_4: 'خلية 4',
	cell_5: 'خلية 5',

	h_wrap: 'صفوف ملتفّة: موسّطة، محاذاة إلى النهاية، عمود واحد، من اليسار إلى اليمين',
	p_wrap:
		'يقرأ اكتشاف الالتفاف اتجاه التدفق من أول عقدتين، ويسأل هل تقع العقدة التالية أبعد على امتداده من كلتا الحافتين. الصفوف الموسّطة والمحاذاة إلى النهاية تستخدم عروضًا مختلطة، فيبدأ الصف الأخير أبعد مما انتهى عنده أول عنصر في الصف السابق: الحافة الأمامية وحدها قرأت ذلك على أنه لا التفاف. تجري الصفوف هنا من اليمين إلى اليسار؛ والصفّان الأخيران من اليسار إلى اليمين، أحدهما باتجاه الكتابة والآخر بـ flex-direction.'
};

const align_labels: Record<string, string> = { center: 'وسط', end: 'نهاية', start: 'بداية' };

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

const nodes: Record<string, DocumentNode> = structuredClone(playground_doc.nodes);

for (const [id, value] of Object.entries(texts)) {
	const node = nodes[id];
	if (!node) throw new Error(`playground_doc_ar: no node ${id}`);
	const properties = typeof value === 'string' ? { content: value } : value;
	for (const [property, content] of Object.entries(properties)) {
		if (!(property in node)) throw new Error(`playground_doc_ar: ${id} has no ${property}`);
		node[property] = text(content);
	}
}

// The wrapping rows: cells named after their alignment, and every row's
// direction swapped.
for (const node of Object.values(nodes)) {
	if (node.type !== 'wrap') continue;
	node.dir = node.dir === 'rtl' ? 'ltr' : 'rtl';
	node.cells.nodes.forEach((cell_id: string, i: number) => {
		nodes[cell_id].content = text(`${align_labels[node.align as string]} ${i + 1}`);
	});
}

export const playground_doc_ar: Document = {
	document_id: playground_doc.document_id,
	nodes
};
