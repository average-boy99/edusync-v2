import React, { useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowLeft, Mail, CheckCircle2, HelpCircle, ShieldCheck, KeyRound, UserCheck, Lock } from 'lucide-react';
import { Link } from 'react-router-dom';

const HowToCard = ({ icon: Icon, title, desc }: { icon: React.ElementType; title: string; desc: string }) => (
  <div className="flex items-start gap-3 p-3 rounded-xl bg-blue-50 border border-blue-100">
    <div className="mt-0.5 shrink-0 bg-blue-100 p-1.5 rounded-lg">
      <Icon className="w-4 h-4 text-blue-600" />
    </div>
    <div>
      <p className="text-xs font-bold text-neutral-800">{title}</p>
      <p className="text-[11px] text-neutral-500 mt-0.5 leading-relaxed">{desc}</p>
    </div>
  </div>
);

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim()) {
      setError('Please enter your registered email address.');
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
      setSent(true);
    } catch (err: any) {
      if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-email') {
        setError('No account found with this email. Check your email or contact your admin.');
      } else {
        setError(err.message || 'Failed to send reset link. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-neutral-100 via-white to-blue-50 p-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-md space-y-4"
      >
        {/* Main Card */}
        <Card className="border-none shadow-2xl bg-white overflow-hidden rounded-3xl">
          <div className="h-2 bg-gradient-to-r from-primary via-blue-500 to-indigo-500" />

          <CardHeader className="text-center pb-2 pt-6">
            <div className="flex justify-center mb-3">
              <div className="bg-blue-50 p-3 rounded-2xl">
                <KeyRound className="w-8 h-8 text-primary" />
              </div>
            </div>
            <CardTitle className="text-xl font-black tracking-tight text-neutral-900">
              {sent ? 'Check Your Email' : 'Reset Password'}
            </CardTitle>
            <CardDescription className="text-neutral-500 mt-1.5 text-xs font-serif italic">
              {sent
                ? 'A secure password reset link has been sent.'
                : "Enter the email you used to register. We'll send a reset link."}
            </CardDescription>
          </CardHeader>

          <CardContent className="pt-2 pb-6 space-y-4">
            <AnimatePresence mode="wait">
              {sent ? (
                <motion.div
                  key="success"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="space-y-4"
                >
                  <div className="flex flex-col items-center gap-2 p-4 bg-emerald-50 rounded-2xl border border-emerald-100">
                    <CheckCircle2 className="w-10 h-10 text-emerald-500" />
                    <p className="text-sm font-bold text-emerald-800 text-center">Reset link sent to:</p>
                    <p className="text-xs font-mono text-emerald-700 bg-emerald-100 px-3 py-1 rounded-full">
                      {email}
                    </p>
                  </div>

                  <div className="space-y-2 text-xs text-neutral-500 text-center">
                    <p>📧 Open the email and click the <strong>"Reset Password"</strong> link.</p>
                    <p>🔐 You'll be taken to a secure page to set your new password.</p>
                    <p>⏱️ The link expires in <strong>1 hour</strong>.</p>
                    <p>📁 Check your <strong>Spam / Junk</strong> folder if you don't see it.</p>
                  </div>

                  <Button
                    variant="outline"
                    className="w-full rounded-xl border-neutral-200"
                    onClick={() => { setSent(false); setEmail(''); }}
                  >
                    Try a different email
                  </Button>
                </motion.div>
              ) : (
                <motion.form
                  key="form"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  onSubmit={handleSubmit}
                  className="space-y-3.5"
                >
                  {error && (
                    <motion.div
                      initial={{ scale: 0.95, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      className="p-3 bg-red-50 text-destructive text-xs font-bold rounded-2xl border border-red-100"
                    >
                      {error}
                    </motion.div>
                  )}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-neutral-500 uppercase tracking-widest pl-1 font-mono">
                      Registered Email Address
                    </label>
                    <Input
                      type="email"
                      placeholder="e.g. user@domain.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="bg-neutral-50 border-neutral-200 focus:bg-white h-11 rounded-xl"
                    />
                  </div>
                  <Button
                    type="submit"
                    className="w-full py-5 text-sm font-bold flex items-center justify-center gap-2 rounded-xl mt-2"
                    disabled={loading}
                  >
                    <Mail className="w-4 h-4" />
                    {loading ? 'Sending...' : 'Send Reset Link'}
                  </Button>
                </motion.form>
              )}
            </AnimatePresence>

            {/* Back to Login */}
            <div className="text-center">
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </Link>
            </div>
          </CardContent>
        </Card>

        {/* How to Get Credentials Help Section */}
        <Card className="border-none shadow-lg bg-white overflow-hidden rounded-3xl">
          <CardContent className="pt-4 pb-5">
            <button
              type="button"
              onClick={() => setShowHelp(!showHelp)}
              className="w-full flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-blue-500" />
                <span className="text-sm font-bold text-neutral-700">How do I get my login credentials?</span>
              </div>
              <motion.span
                animate={{ rotate: showHelp ? 180 : 0 }}
                className="text-neutral-400 text-lg font-light"
              >
                ↓
              </motion.span>
            </button>

            <AnimatePresence>
              {showHelp && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.25 }}
                  className="overflow-hidden"
                >
                  <div className="mt-4 space-y-2.5">
                    <HowToCard
                      icon={UserCheck}
                      title="For Students"
                      desc="Your institution HOD or faculty will give you an email + password when you are enrolled. You sign up using those credentials. If you haven't received them, contact your class faculty or HOD office."
                    />
                    <HowToCard
                      icon={ShieldCheck}
                      title="For Faculty"
                      desc="Your HOD creates your faculty account and provides you with a username (email) and temporary password. Use 'Sign Up' with those to activate your account for the first time."
                    />
                    <HowToCard
                      icon={Lock}
                      title="Forgot Your Password?"
                      desc="Use this page to reset it via the email linked to your account. Enter your registered email above and click 'Send Reset Link'. A secure link will arrive in your inbox within a minute."
                    />
                    <HowToCard
                      icon={Mail}
                      title="Don't know your email?"
                      desc="Contact your institution HOD or the IT office. They can look up your registered email and resend your credentials. HOD contact is usually displayed on your institution notice board."
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
