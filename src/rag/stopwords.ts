/**
 * Words of a question that say nothing about what is searched, in English and
 * Portuguese. They matter more than usual here: a Portuguese "como" or "os" is
 * rare in an English codebase, so the ranking takes it for a meaningful word.
 */
const words = (list: string) => list.split(" ");

export const STOPWORDS: ReadonlySet<string> = new Set([
  ...words("a an and are as at be by can do does for from has have how i if in into is it its of on or so than"),
  ...words("that the their them then there these they this to too was what when where which who why will with would"),
  ...words("o os as um uma uns umas e é de do da dos das em no na nos nas para por pelo pela com sem que se como"),
  ...words("quando onde qual quais quem porque ao aos à às ou mais mas não já ele ela eles elas seu sua seus suas"),
  ...words("dele dela isso essa esse este esta ser são foi está estão tem têm há num numa cada ainda me"),
]);
