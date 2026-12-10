const privateData = [
  /[^\s<>@]+@[^\s<>@]+\.[\p{L}]{2,}/u,
  /(?<!\d)(?:\+82[\s.-]*(?:(?:\(0\)|0)[\s.-]*)?|\(?0)(?:1[016789]|2|[3-6][1-5]|50\d|70|80)\)?[\s.-]*\d{3,4}[\s.-]*\d{4}(?!\d)/,
  /(?<!\d)\d{6}[\s.-]?[1-8]\d{6}(?!\d)/,
  /\bsk-(?:ws)-[\w.-]+|\bmaas[.]aliyuncs[.]com\b/i,
];

export const privateDataMessage = '입력에서 이메일 주소·전화번호·개인 식별번호·접속 정보를 지우고 비식별 문구만 남겨 주세요.';

export function containsPrivateData(text) {
  const normalized = text.normalize('NFKC');
  return privateData.some(pattern => pattern.test(normalized));
}
