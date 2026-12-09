/* Генерация PDF документа норм СИЗ прямо в браузере (для предпросмотра/печати без сервера).
   Макет повторяет previewHtml и шаблон Normy.docx. */
function makeNormyPdf(docRows, meta) {
  meta = meta || {};
  pdfMake.vfs = window.NORMY_FONTS;
  pdfMake.fonts = {
    LiberationSerif: {
      normal: 'LiberationSerif-Regular.ttf',
      bold: 'LiberationSerif-Bold.ttf',
      italics: 'LiberationSerif-Italic.ttf',
      bolditalics: 'LiberationSerif-BoldItalic.ttf'
    }
  };
  const mm = v => v * 2.83465;
  const orgQ = meta.orgPlain ? '«' + meta.orgPlain + '»' : '';
  const title = meta.orgPlain
    ? 'Нормы выдачи средств индивидуальной защиты и смывающих средств работникам «' + meta.orgPlain + '»'
    : 'НОРМЫ ВЫДАЧИ СИЗ';

  const hdr = [
    'Приложение N 1', 'к Правилам обеспечения', 'работников средствами',
    'индивидуальной защиты', 'и смывающими средствами,', 'утвержденным приказом',
    'Минтруда России', 'от 29 октября 2021 г. N 766н'
  ].map(t => ({ text: t, alignment: 'right', italics: true, lineHeight: 1.15 }));

  let appr;
  if (meta.director) {
    const d = splitDirector(meta.director);
    appr = {
      stack: [
        { text: 'УТВЕРЖДАЮ', alignment: 'right' },
        { text: (d.position ? d.position + ' ' : '') + orgQ, alignment: 'right' },
        { text: '___________ ' + fioShort(d.fio), alignment: 'right' },
        { text: meta.dateText || '', alignment: 'right' }
      ],
      lineHeight: 1.3, margin: [0, 0, 0, 8]
    };
  } else {
    appr = {
      table: {
        widths: [mm(4), mm(38), mm(38), mm(78)],
        body: [[
          '',
          { text: 'УТВЕРЖДАЮ\nРуководитель организации', alignment: 'center' },
          { text: orgQ || '«___»', alignment: 'center' },
          { text: meta.dateText || '«___» ________ 20__ г.' }
        ]]
      },
      layout: 'noBorders', margin: [0, 0, 0, 8]
    };
  }

  const th = t => ({ text: t, alignment: 'center' });
  const normsBody = [[
    th('N п/п'),
    th('Наименование профессии (должности)'),
    th('Тип СИЗ'),
    th('Наименование СИЗ (с указанием конкретных данных о конструкции, классе защиты, категориях эффективности и/или эксплуатационных уровнях)'),
    th('Нормы выдачи с указанием периодичности выдачи, количества на период, единицы измерения (штуки, пары, комплекты, г, мл.)'),
    th('Основание выдачи СИЗ (пункты Единых типовых норм, правил по охране труда и иных документов)')
  ]];
  docRows.forEach(r => {
    normsBody.push([
      { text: String(r.n), alignment: 'center' },
      String(r.profession || ''), String(r.type || ''), String(r.name || ''),
      String(r.normText || ''), String(r.basis || '')
    ]);
  });

  const sigLine = txt => ({ text: txt, alignment: 'center', border: [false, false, false, true] });
  const sig = {
    table: {
      widths: ['*', mm(26), mm(4.5), mm(42), mm(4.5)],
      body: [
        [
          { text: 'Ответственное лицо', border: [false, false, false, false], margin: [0, 0, 0, 0] },
          sigLine(''), { text: '', border: [false, false, false, false] },
          sigLine(meta.initials || ''), { text: '', border: [false, false, false, false] }
        ],
        [
          '',
          { text: '(подпись)', alignment: 'center', margin: [0, 2, 0, 0] },
          '',
          { text: '(фамилия, инициалы)', alignment: 'center', margin: [0, 2, 0, 0] },
          ''
        ]
      ]
    },
    layout: 'noBorders', margin: [mm(2.5), 26, 0, 0]
  };

  const dd = {
    pageSize: 'A4',
    pageMargins: [mm(30), mm(20), mm(15), mm(20)],
    defaultStyle: { font: 'LiberationSerif', fontSize: 12, lineHeight: 1.15 },
    content: [
      { stack: hdr, margin: [0, 0, 0, 4] },
      { text: title, alignment: 'center', bold: true, fontSize: 18, lineHeight: 1.2, margin: [0, 16, 0, 12] },
      appr,
      {
        table: {
          // pdfMake прибавляет к каждой колонке внутренние отступы 4 + 4 pt
          // и внешние границы по 0,5 pt с каждой стороны. Вычитаем эти 9 pt
          // заранее: фактическая ширина таблицы остаётся ровно 160 мм.
          widths: [
            mm(9.5) - 9, mm(30) - 9, mm(23) - 9,
            mm(38) - 9, mm(27) - 9, mm(32.5) - 9
          ],
          body: normsBody
        },
        margin: [mm(2.5), 6, 0, 0]
      },
      sig
    ]
  };
  return new Promise(resolve => pdfMake.createPdf(dd).getBlob(resolve));
}
