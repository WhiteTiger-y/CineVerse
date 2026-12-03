
import { motion } from 'framer-motion';
import ReactMarkdown from 'react-markdown';

// Bot replies can contain links from the web: open them in a new tab without
// giving the target page a handle back to this window.
const markdownComponents = {
  a: ({ node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer nofollow" className="text-purple-300 underline" />
  ),
};

export default function Message({ sender, text }) {
  const isUser = sender === 'user';

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className={`flex mb-4 ${isUser ? 'justify-end' : 'justify-start'}`}
    >
      <div
        className={`max-w-lg px-5 py-3 rounded-2xl shadow-lg ${
          isUser
            ? 'bg-gradient-to-br from-fuchsia-900 via-pink-800 to-fuchsia-900 text-white rounded-br-none'
            : 'bg-slate-700/50 text-gray-200 rounded-bl-none'
        }`}
      >
        {isUser ? (
          <p className="leading-relaxed">{text}</p>
        ) : (
          <ReactMarkdown className="prose prose-invert max-w-none leading-relaxed" components={markdownComponents}>{text}</ReactMarkdown>
        )}
      </div>
    </motion.div>
  );
}